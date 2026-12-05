package com.asteroidpatrol.game;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Color;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.InputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
import org.json.JSONException;
import java.util.Collections;

public final class PatrolActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final int OPEN_GAME_FILE = 31;
    private static final int SAVE_PROGRESS = 32;
    private static final int MAX_BACKUP_BYTES = 64 * 1024;
    private WebView game;
    private byte[] pendingBackupBytes;
    private ValueCallback<Uri[]> pendingFile;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                            WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        game = new WebView(this);
        game.setBackgroundColor(Color.rgb(9, 14, 33));
        WebSettings settings = game.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setTextZoom(100);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(true);
        game.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                        FileChooserParams params) {
                if (view != game || !isGamePage(view.getUrl())) return false;
                completeFileSelection(null);
                pendingFile = callback;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                picker.addCategory(Intent.CATEGORY_OPENABLE);
                // Some document providers label MIDI as generic binary data.
                // The game validates the selected file before using it.
                picker.setType("*/*");
                try {
                    startActivityForResult(picker, OPEN_GAME_FILE);
                } catch (ActivityNotFoundException exception) {
                    completeFileSelection(null);
                }
                return true;
            }
        });
        game.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigation(view, request.getUrl(), request.isForMainFrame());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNavigation(view, Uri.parse(url), true);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!request.getUrl().toString().startsWith(ORIGIN + "/")) {
                    return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                                                   Collections.emptyMap(), null);
                }
                String path = request.getUrl().getPath();
                String file, mime;
                if ("/".equals(path) || "/index.html".equals(path)) {
                    file = "index.html"; mime = "text/html";
                } else if ("/icon-192.png".equals(path) || "/icon-512.png".equals(path)) {
                    file = path.substring(1); mime = "image/png";
                } else if ("/app.webmanifest".equals(path)) {
                    file = "app.webmanifest"; mime = "application/manifest+json";
                } else {
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                                                   Collections.emptyMap(), null);
                }
                try {
                    InputStream content = getAssets().open(file);
                    return new WebResourceResponse(mime, "UTF-8", content);
                } catch (IOException ignored) {
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                                                   Collections.emptyMap(), null);
                }
            }
        });
        setContentView(game);
        game.loadUrl(ORIGIN + "/index.html");
    }

    private boolean handleNavigation(WebView view, Uri url, boolean mainFrame) {
        if (url.toString().startsWith(ORIGIN + "/save-progress#")) {
            if (mainFrame && isGamePage(view.getUrl())) saveProgress(url.getFragment());
            return true;
        }
        return !url.toString().startsWith(ORIGIN + "/");
    }

    private void saveProgress(String json) {
        if (pendingBackupBytes != null || json == null || json.length() > MAX_BACKUP_BYTES) return;
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BACKUP_BYTES) {
            reportBackup("Резервная копия слишком большая.");
            return;
        }
        try {
            JSONObject profile = new JSONObject(json);
            if (!"asteroid-patrol".equals(profile.optString("game")) || profile.optInt("version") != 1) return;
        } catch (JSONException exception) {
            return;
        }
        Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType("application/json");
        picker.putExtra(Intent.EXTRA_TITLE, "asteroid-patrol-progress.json");
        pendingBackupBytes = bytes;
        try {
            startActivityForResult(picker, SAVE_PROGRESS);
        } catch (ActivityNotFoundException exception) {
            pendingBackupBytes = null;
            reportBackup("На устройстве недоступно окно сохранения файла.");
        }
    }

    private void reportBackup(String message) {
        if (game != null) {
            game.evaluateJavascript("setText(ui.backupStatus," + JSONObject.quote(message) + ");", null);
        }
    }

    private void writeBackup(Uri uri) {
        byte[] bytes = pendingBackupBytes;
        pendingBackupBytes = null;
        if (bytes == null || uri == null || !"content".equals(uri.getScheme())) return;
        try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
            if (output == null) throw new IOException("No document stream");
            output.write(bytes);
            output.flush();
        } catch (IOException | SecurityException exception) {
            reportBackup("Не удалось сохранить резервную копию.");
            return;
        }
        reportBackup("Резервная копия сохранена.");
    }

    private boolean isGamePage(String url) {
        return (ORIGIN + "/index.html").equals(url) || (ORIGIN + "/").equals(url);
    }

    private void completeFileSelection(Uri[] uris) {
        ValueCallback<Uri[]> callback = pendingFile;
        pendingFile = null;
        if (callback != null) callback.onReceiveValue(uris);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        Uri uri = resultCode == RESULT_OK && data != null ? data.getData() : null;
        if (requestCode == SAVE_PROGRESS) {
            writeBackup(uri);
            return;
        }
        if (requestCode != OPEN_GAME_FILE) return;
        completeFileSelection(uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
    }

    @Override protected void onPause() {
        if (game != null) {
            game.evaluateJavascript("if(typeof suspendFlight==='function')suspendFlight();", null);
            game.onPause();
        }
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (game != null) game.onResume();
    }
    @Override protected void onDestroy() {
        completeFileSelection(null);
        if (game != null) { game.destroy(); game = null; }
        super.onDestroy();
    }
}
