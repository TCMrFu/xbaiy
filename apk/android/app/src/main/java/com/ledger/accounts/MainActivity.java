package com.ledger.accounts;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // FLAG_SECURE 挡住两件事：系统在「最近任务」里抓的缩略图，以及截屏/录屏。
        // WebView 的锁屏是靠 visibilitychange 触发的，那一下切后台和系统抓缩略图
        // 几乎是同时的，存在竞态——缩略图可能截到还没清干净的明文。
        // 代价是用户自己也没法截屏；这个应用里全是账号密码，宁可不能截。
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE,
                             WindowManager.LayoutParams.FLAG_SECURE);
        super.onCreate(savedInstanceState);

        // WebView 里 <a download href="blob:..."> 的下载请求走的是
        // WebViewClient.onDownloadStart，而 Capacitor 没有实现它 —— 没设 DownloadListener
        // 就等于把这个请求直接丢掉。界面上 toast 照样弹「已下载」，文件却根本不存在。
        // 备份是唯一的灾备手段，这条路必须是通的，所以给 JS 开一个直接落盘的通道。
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().addJavascriptInterface(new DownloadBridge(), "LedgerDownload");
            bridge.getWebView().addJavascriptInterface(new UiBridge(), "LedgerUI");
        }
    }

    /**
     * 状态栏配色。JS 在每次切主题/皮肤时把当前底色和「底色是不是浅的」传进来，
     * 原生侧不维护颜色表，皮肤怎么加都不用改这里。
     */
    private class UiBridge {
        @JavascriptInterface
        public void setStatusBar(String color, boolean lightBg) {
            // JavaBridge 线程调用，改窗口是 UI 线程的活
            runOnUiThread(() -> {
                try {
                    int c = android.graphics.Color.parseColor(color);
                    getWindow().setStatusBarColor(c);
                    // 颜色在 dumpsys 里只显示主题资源号，读不出来，打条日志便于真机核对
                    android.util.Log.i("LedgerUI", "statusBar=" + color + " lightBg=" + lightBg);
                    // SYSTEM_UI_FLAG_LIGHT_STATUS_BAR 的语义是「状态栏背景是浅的，请把图标画深」。
                    // 所以只有浅底才加这个标志；深底必须去掉它，否则深图标压在深底上看不见。
                    // API 23 起才有这个标志，minSdk 正好是 23。
                    android.view.View decor = getWindow().getDecorView();
                    int flags = decor.getSystemUiVisibility();
                    if (lightBg) {
                        flags |= android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    } else {
                        flags &= ~android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    }
                    decor.setSystemUiVisibility(flags);
                } catch (Exception ignored) { }
            });
        }
    }

    /** 把 JS 传来的 base64 内容写成公共 Download 目录下的文件。 */
    private class DownloadBridge {
        /** 回查 MediaStore 实际给出的文件名（同名冲突时系统会加 " (n)"）。 */
        private String displayNameOf(ContentResolver cr, Uri uri, String fallback) {
            try (android.database.Cursor cur = cr.query(uri,
                    new String[]{MediaStore.Downloads.DISPLAY_NAME}, null, null, null)) {
                if (cur != null && cur.moveToFirst()) {
                    String n = cur.getString(0);
                    if (n != null && !n.isEmpty()) return n;
                }
            } catch (Exception ignored) { }
            return fallback;
        }

        /**
         * @return 成功时返回落盘路径，失败返回以 "ERR:" 开头的说明。
         * 由 WebView 的 JavaBridge 线程调用，不在主线程，直接做 IO 无妨。
         */
        @JavascriptInterface
        public String save(String name, String base64) {
            // 文件名来自 JS，先剔掉路径分隔符，避免 ../ 之类穿出目标目录
            String safe = name == null ? "backup.json" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
            if (safe.isEmpty()) safe = "backup.json";
            byte[] bytes;
            try {
                bytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (Exception e) {
                return "ERR:内容解码失败";
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                // Android 10+ 走 MediaStore，不需要任何存储权限就能写进公共 Download
                ContentResolver cr = getContentResolver();
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                cv.put(MediaStore.Downloads.MIME_TYPE, "application/json");
                cv.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = null;
                try {
                    uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) return "ERR:系统拒绝了写入请求";
                    try (OutputStream os = cr.openOutputStream(uri)) {
                        if (os == null) return "ERR:打不开输出流";
                        os.write(bytes);
                    }
                    cv.clear();
                    cv.put(MediaStore.Downloads.IS_PENDING, 0);
                    cr.update(uri, cv, null, null);
                    // 同名文件已存在时，MediaStore 会自动改名成 "xxx (1).json"。
                    // 提示里必须报真实落地的名字，否则用户按提示去找会找不到。
                    return "Download/" + displayNameOf(cr, uri, safe);
                } catch (Exception e) {
                    if (uri != null) {
                        try { cr.delete(uri, null, null); } catch (Exception ignored) { }
                    }
                    return "ERR:" + e.getMessage();
                }
            }

            // Android 9 及以下没有 MediaStore.Downloads，退到应用自己的外部目录。
            // 这个路径不需要运行时权限，卸载时随应用一起删掉。
            try {
                File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) return "ERR:外部存储不可用";
                if (!dir.exists() && !dir.mkdirs()) return "ERR:建目录失败";
                File out = new File(dir, safe);
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(bytes);
                }
                return out.getAbsolutePath();
            } catch (Exception e) {
                return "ERR:" + e.getMessage();
            }
        }
    }
}
