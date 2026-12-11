package com.examiner.app;

import android.app.Activity;
import android.content.SharedPreferences;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Base64;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;

public class MainActivity extends Activity {
    private static final int PICK_FILE = 1;
    private WebView web;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#111111"));
        setContentView(web);

        // Keep content clear of the status and navigation bars (Android 15 draws apps edge to edge)
        web.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets b = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(b.left, b.top, b.right, b.bottom);
            } else {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // progress, history and content are kept on the phone
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith("http")) { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); return true; }
                return false;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public android.graphics.Bitmap getDefaultVideoPoster() {
                return android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888);
            }
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                String[] types = params.getAcceptTypes();
                i.setType(types.length == 1 && types[0].startsWith("image/") ? "image/*" : "*/*");
                try { startActivityForResult(Intent.createChooser(i, "Choose a file"), PICK_FILE); }
                catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });
        web.loadUrl("file:///android_asset/index.html");
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == PICK_FILE && fileCallback != null) {
            Uri[] result = (res == RESULT_OK && data != null && data.getData() != null) ? new Uri[]{data.getData()} : null;
            fileCallback.onReceiveValue(result);
            fileCallback = null;
        }
    }

    @Override protected void onPause() { super.onPause(); if (web != null) web.evaluateJavascript("window.appPaused&&appPaused()", null); }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.appBack&&appBack())?'1':'0'", v -> {
            if (v == null || !v.contains("1")) MainActivity.super.onBackPressed();
        });
    }

    private void share(String name, String mime, byte[] bytes) {
        try {
            File dir = new File(getCacheDir(), "exports");
            dir.mkdirs();
            File f = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "-"));
            try (FileOutputStream o = new FileOutputStream(f)) { o.write(bytes); }
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".files", f);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(send, "Share"));
        } catch (Exception e) {
            Toast.makeText(this, "Sharing failed: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    class Bridge {
        @JavascriptInterface public void shareFile(String name, String text) {
            runOnUiThread(() -> share(name, name.endsWith(".csv") ? "text/csv" : "application/json", text.getBytes(StandardCharsets.UTF_8)));
        }
        @JavascriptInterface public void shareBase64(String name, String mime, String b64) {
            runOnUiThread(() -> share(name, mime, Base64.decode(b64, Base64.DEFAULT)));
        }
        @JavascriptInterface public void copy(String text) {
            runOnUiThread(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Examiner", text)));
        }
        @JavascriptInterface public void vibrate(int ms) {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createOneShot(Math.max(10, Math.min(ms, 1000)), VibrationEffect.DEFAULT_AMPLITUDE));
        }
        /** Strict exams: stop screenshots and screen recording while the exam runs. */
        @JavascriptInterface public void setSecure(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            });
        }
        /** Network requests made natively, so the leaderboard and AI work from a local file page. */
        @JavascriptInterface public void http(String id, String method, String url, String headersJson, String body) {
            new Thread(() -> {
                int status = 0; String text;
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setRequestMethod(method);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(240000);
                    JSONObject h = new JSONObject(headersJson);
                    for (Iterator<String> it = h.keys(); it.hasNext(); ) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
                    if (body != null && !body.isEmpty() && !"GET".equals(method)) {
                        c.setDoOutput(true);
                        try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
                    }
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    if (in != null) { byte[] b = new byte[16384]; int n; while ((n = in.read(b)) > 0) buf.write(b, 0, n); in.close(); }
                    text = buf.toString("UTF-8");
                } catch (Exception e) {
                    text = "{\"error\":{\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}}";
                }
                final String js = "window.__http(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + ")";
                runOnUiThread(() -> web.evaluateJavascript(js, null));
            }).start();
        }
        /* ===== Fingerprint / face sign-in: the sign-in key is locked inside the phone's secure chip
           (Android Keystore) and can only be unlocked by the owner's fingerprint or face. ===== */
        @android.annotation.SuppressLint("NewApi")
        @JavascriptInterface public boolean bioAvailable() {
            if (Build.VERSION.SDK_INT < 30) return false;
            BiometricManager bm = getSystemService(BiometricManager.class);
            return bm != null && bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        }
        @JavascriptInterface public boolean bioHas() { return bioPrefs().contains("ct"); }
        @android.annotation.SuppressLint("NewApi")
        @JavascriptInterface public void bioClear() {
            bioPrefs().edit().clear().apply();
            try { KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null); ks.deleteEntry(BIO_KEY); } catch (Exception e) { }
        }
        @android.annotation.SuppressLint("NewApi")
        @JavascriptInterface public void bioSave(String secret) {
            if (Build.VERSION.SDK_INT < 30) { bioReply(false, "Needs Android 11 or newer."); return; }
            runOnUiThread(() -> {
                try {
                    bioClear();
                    KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
                    kg.init(new KeyGenParameterSpec.Builder(BIO_KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(true)
                        .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG).build());
                    SecretKey key = kg.generateKey();
                    Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key);
                    bioPrompt("Turn on fingerprint sign-in", c, cipher -> {
                        byte[] ct = cipher.doFinal(secret.getBytes(StandardCharsets.UTF_8));
                        bioPrefs().edit().putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP)).putString("ct", Base64.encodeToString(ct, Base64.NO_WRAP)).apply();
                        return "";
                    });
                } catch (Exception e) { bioReply(false, String.valueOf(e.getMessage())); }
            });
        }
        @android.annotation.SuppressLint("NewApi")
        @JavascriptInterface public void bioLoad() {
            if (Build.VERSION.SDK_INT < 30 || !bioHas()) { bioReply(false, "Fingerprint sign-in isn't set up on this phone."); return; }
            runOnUiThread(() -> {
                try {
                    KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null);
                    SecretKey key = (SecretKey) ks.getKey(BIO_KEY, null);
                    if (key == null) { bioClear(); bioReply(false, "Fingerprint sign-in isn't set up on this phone."); return; }
                    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                    c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, Base64.decode(bioPrefs().getString("iv", ""), Base64.NO_WRAP)));
                    bioPrompt("Sign in to Quizzio", c, cipher -> new String(cipher.doFinal(Base64.decode(bioPrefs().getString("ct", ""), Base64.NO_WRAP)), StandardCharsets.UTF_8));
                } catch (android.security.keystore.KeyPermanentlyInvalidatedException e) {
                    bioClear(); bioReply(false, "Your fingerprints changed. Sign in with your password and turn fingerprint sign-in on again.");
                } catch (Exception e) { bioReply(false, String.valueOf(e.getMessage())); }
            });
        }
    }
    private static final String BIO_KEY = "quizzio_bio";
    private SharedPreferences bioPrefs() { return getSharedPreferences("quizzio_bio", MODE_PRIVATE); }
    interface BioStep { String run(Cipher c) throws Exception; }
    private void bioReply(boolean ok, String text) {
        final String js = "window.__bio&&window.__bio(" + ok + "," + JSONObject.quote(text == null ? "" : text) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }
    @android.annotation.SuppressLint("NewApi")
    private void bioPrompt(String title, Cipher cipher, BioStep step) {
        if (Build.VERSION.SDK_INT < 30) { bioReply(false, "Needs Android 11 or newer."); return; }
        BiometricPrompt p = new BiometricPrompt.Builder(this).setTitle(title).setSubtitle("Use your fingerprint or face")
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .setNegativeButton("Use password", getMainExecutor(), (d, w) -> bioReply(false, "cancel")).build();
        p.authenticate(new BiometricPrompt.CryptoObject(cipher), new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) {
                try { bioReply(true, step.run(r.getCryptoObject().getCipher())); } catch (Exception e) { bioReply(false, String.valueOf(e.getMessage())); }
            }
            @Override public void onAuthenticationError(int code, CharSequence msg) { bioReply(false, code == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED || code == BiometricPrompt.BIOMETRIC_ERROR_CANCELED ? "cancel" : String.valueOf(msg)); }
        });
    }
}
