package com.shuati.bao;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 一次性数据迁移：用隐藏的 WebView 打开旧版网页（assets/app.html），
 * 把 IndexedDB 里的题库/题目/记录/设置整批导出给原生层写进 SQLite。
 * 迁移完就不再需要 WebView，日常使用全是原生界面。
 */
public class MigrateActivity extends Activity {
    public static final String EXTRA_THEN_HOME = "thenHome";

    private WebView wv;
    private TextView tip;
    private ProgressBar bar;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile boolean finished = false;
    private int banks = 0, questions = 0, records = 0, metas = 0;
    private volatile boolean cleared = false;

    private LinearLayout rootView;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        rootView = buildUi();
        setContentView(rootView);

        wv = new WebView(this);
        /* 必须挂进窗口：未 attach 的 WebView 里 IndexedDB 可能一直不回调。
           挂成 1dp 透明，用户看不到。 */
        wv.setAlpha(0f);
        rootView.addView(wv, new LinearLayout.LayoutParams(H.dp(this, 1), H.dp(this, 1)));
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        wv.addJavascriptInterface(new Bridge(), "NativeExport");
        wv.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) {
                ui.postDelayed(MigrateActivity.this::runExport, 600);
            }
        });
        wv.loadUrl("file:///android_asset/app.html");
    }

    private LinearLayout buildUi() {
        LinearLayout root = H.col(this);
        root.setBackgroundColor(H.BG);
        root.setGravity(Gravity.CENTER);
        TextView t = H.text(this, "正在把网页版数据搬到原生版…", 17, H.INK);
        t.setTypeface(t.getTypeface(), android.graphics.Typeface.BOLD);
        tip = H.text(this, "读取题库、题目和练习记录，只做一次", 13, H.SUB);
        tip.setPadding(0, H.dp(this, 8), 0, H.dp(this, 18));
        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setIndeterminate(true);
        LinearLayout box = H.col(this);
        box.setGravity(Gravity.CENTER);
        box.setPadding(H.dp(this, 32), 0, H.dp(this, 32), 0);
        box.addView(t);
        box.addView(tip);
        box.addView(bar, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, H.dp(this, 6)));
        root.addView(box);
        return root;
    }

    private void runExport() {
        String js = "(function(){try{"
                + "var done=function(m){NativeExport.finish(String(m));};"
                + "var req=indexedDB.open('QuizAppDB');"
                + "req.onerror=function(){done('err 打不开本地库');};"
                + "req.onupgradeneeded=function(){done('empty');};"
                + "req.onsuccess=function(){var db=req.result;"
                + " var all=function(name,cb){try{var t=db.transaction(name,'readonly');var q=t.objectStore(name).getAll();q.onsuccess=function(){cb(q.result||[]);};q.onerror=function(){cb([]);};}catch(e){cb([]);}};"
                + " all('banks',function(bs){"
                + "   if(!bs.length){done('empty');return;}"
                + "   NativeExport.banks(JSON.stringify(bs));"
                + "   all('questions',function(qs){"
                + "     for(var i=0;i<qs.length;i+=50){NativeExport.questions(JSON.stringify(qs.slice(i,i+200)));}"
                + "     all('records',function(rs){"
                + "       for(var j=0;j<rs.length;j+=500){NativeExport.records(JSON.stringify(rs.slice(j,j+500)));}"
                + "       all('meta',function(ms){var o={};for(var k=0;k<ms.length;k++){o[ms[k].key]=ms[k].value;}NativeExport.meta(JSON.stringify(o));done('ok '+bs.length+' '+qs.length+' '+rs.length+' '+ms.length);});"
                + "     });"
                + "   });"
                + " });"
                + "};"
                + "}catch(e){NativeExport.finish('err '+e.message);}})();";
        wv.evaluateJavascript(js, null);
    }

    private class Bridge {
        @JavascriptInterface public void banks(String json) {
            try {
                JSONArray a = new JSONArray(json);
                Db db = Db.get(MigrateActivity.this);
                if (!cleared) { db.clearAll(); cleared = true; }   // 重新导入：先清空再灌，记录不会重复
                for (int i = 0; i < a.length(); i++) { db.putBank(a.getJSONObject(i)); banks++; }
                progress("题库 " + banks);
            } catch (Exception e) { Log.w("migrate", "banks", e); }
        }

        @JavascriptInterface public void questions(String json) {
            try {
                JSONArray a = new JSONArray(json);
                Db db = Db.get(MigrateActivity.this);
                db.getWritableDatabase().beginTransaction();
                try {
                    for (int i = 0; i < a.length(); i++) { db.putQuestion(a.getJSONObject(i)); questions++; }
                    db.getWritableDatabase().setTransactionSuccessful();
                } finally { db.getWritableDatabase().endTransaction(); }
                progress("题目 " + questions);
            } catch (Exception e) { Log.w("migrate", "questions", e); }
        }

        @JavascriptInterface public void records(String json) {
            try {
                JSONArray a = new JSONArray(json);
                Db db = Db.get(MigrateActivity.this);
                db.getWritableDatabase().beginTransaction();
                try {
                    for (int i = 0; i < a.length(); i++) {
                        JSONObject r = a.getJSONObject(i);
                        db.putRecord(r.optString("questionId"), r.optString("bankId"), r.optBoolean("correct"), r.optLong("time", System.currentTimeMillis()));
                        records++;
                    }
                    db.getWritableDatabase().setTransactionSuccessful();
                } finally { db.getWritableDatabase().endTransaction(); }
                progress("练习记录 " + records);
            } catch (Exception e) { Log.w("migrate", "records", e); }
        }

        @JavascriptInterface public void meta(String json) {
            try {
                JSONObject o = new JSONObject(json);
                Db db = Db.get(MigrateActivity.this);
                java.util.Iterator<String> it = o.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    db.putMeta(k, String.valueOf(o.get(k)));
                    metas++;
                }
                progress("设置 " + metas);
            } catch (Exception e) { Log.w("migrate", "meta", e); }
        }

        @JavascriptInterface public void finish(String result) {
            Log.i("migrate", "finish " + result);
            ui.post(() -> onDone(result));
        }
    }

    private void progress(String msg) {
        ui.post(() -> { if (tip != null) tip.setText(msg); });
    }

    private void onDone(String result) {
        if (finished) return;
        finished = true;
        Db db = Db.get(this);
        if (result.startsWith("ok")) {
            db.putMeta("nativeMigrated", String.valueOf(System.currentTimeMillis()));
            tip.setText("完成：题库 " + banks + " 个 · 题目 " + questions + " 题 · 记录 " + records + " 条");
        } else if (result.startsWith("empty")) {
            db.putMeta("nativeMigrated", String.valueOf(System.currentTimeMillis()));
            tip.setText("没有找到网页版数据，先当新装用");
        } else {
            tip.setText("迁移失败：" + result);
        }
        bar.setIndeterminate(false);
        bar.setProgress(100);
        final boolean err = result.startsWith("err");
        final boolean thenHome = getIntent().getBooleanExtra(EXTRA_THEN_HOME, true);
        ui.postDelayed(() -> {
            if (err) {
                // 迁移失败：直接回网页版，保证还能用，不把用户卡在空界面
                startActivity(new Intent(this, LegacyActivity.class));
            } else if (thenHome) {
                startActivity(new Intent(this, MainActivity.class));
            }
            finish();
        }, err ? 2200 : 700);
    }
}
