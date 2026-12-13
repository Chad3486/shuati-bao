package com.shuati.bao;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;
import java.util.Map;

/** 原生主界面：题库 / 顺序 / 复习 / 统计 / 我的。全部系统控件，不再有网页的滚动与手势毛病。 */
public class MainActivity extends Activity {
    private FrameLayout content;
    private LinearLayout nav;
    private final String[] TABS = {"题库", "顺序", "复习", "统计", "我的"};
    private final TextView[] tabViews = new TextView[TABS.length];
    private int tab = 0;
    private long lastBack = 0;
    private Db db;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        db = Db.get(this);
        if (db.getMeta("nativeMigrated") == null) {
            startActivity(new Intent(this, MigrateActivity.class));
            finish();
            return;
        }
        try {
            setContentView(build());
            show(0);
        } catch (Throwable e) {
            android.util.Log.e("native", "init failed", e);
            startActivity(new Intent(this, LegacyActivity.class));
            finish();
        }
    }

    private View build() {
        LinearLayout root = H.col(this);
        root.setBackgroundColor(H.BG);

        content = new FrameLayout(this);
        root.addView(content, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        nav = H.row(this);
        nav.setBackgroundColor(0xFFFFFFFF);
        nav.setPadding(0, H.dp(this, 6), 0, H.dp(this, 8));
        nav.setElevation(H.dp(this, 8));
        for (int i = 0; i < TABS.length; i++) {
            final int idx = i;
            TextView t = H.text(this, TABS[i], 12, H.SUB);
            t.setGravity(Gravity.CENTER);
            t.setPadding(0, H.dp(this, 8), 0, H.dp(this, 6));
            t.setOnClickListener(v -> show(idx));
            nav.addView(t, H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            tabViews[i] = t;
        }
        root.addView(nav, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return root;
    }

    private void paintTabs() {
        for (int i = 0; i < tabViews.length; i++) {
            tabViews[i].setTextColor(i == tab ? H.BLUE : H.SUB);
            tabViews[i].setTypeface(i == tab ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        }
    }

    void show(int i) {
        tab = i;
        paintTabs();
        View page;
        switch (i) {
            case 0: page = pageBanks(); break;
            case 1: page = pageSeq(); break;
            case 2: page = pageReview(); break;
            case 3: page = pageStats(); break;
            default: page = pageMe(); break;
        }
        content.removeAllViews();
        content.addView(page);
    }

    void reload() { show(tab); }

    /* ================= 题库 ================= */

    private View pageBanks() {
        LinearLayout box = H.col(this);
        box.addView(H.titleBar(this, "题库", null));

        ScrollView sv = new ScrollView(this);
        LinearLayout list = H.col(this);
        list.setPadding(H.dp(this, 12), H.dp(this, 12), H.dp(this, 12), H.dp(this, 24));
        List<Db.Bank> banks = db.banks();
        if (banks.isEmpty()) {
            list.addView(empty("还没有题库\n点这里去网页版导入，或在「我的」里重新迁移",
                    v -> startActivity(new Intent(this, LegacyActivity.class))));
        }
        for (Db.Bank b : banks) list.addView(bankCard(b));
        sv.addView(list);
        box.addView(sv, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        return box;
    }

    private View bankCard(final Db.Bank b) {
        LinearLayout card = H.col(this);
        card.setBackground(H.round(0xFFFFFFFF, 16, this));
        card.setPadding(H.dp(this, 16), H.dp(this, 14), H.dp(this, 16), H.dp(this, 14));
        LinearLayout.LayoutParams clp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.bottomMargin = H.dp(this, 10);
        card.setLayoutParams(clp);
        card.setElevation(H.dp(this, 1));

        LinearLayout head = H.row(this);
        TextView name = H.text(this, b.name, 17, H.INK);
        name.setTypeface(name.getTypeface(), Typeface.BOLD);
        head.addView(name, H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (b.frozen) {
            TextView tag = H.text(this, "冻结", 11, H.SUB);
            tag.setBackground(H.round(0xFFF1F3F7, 6, this));
            tag.setPadding(H.dp(this, 7), H.dp(this, 2), H.dp(this, 7), H.dp(this, 2));
            head.addView(tag);
        }
        card.addView(head);

        int acc = b.answered == 0 ? 0 : Math.round(b.correct * 100f / b.answered);
        TextView meta = H.text(this, b.count + " 题 · 已练 " + b.answered + " · 正确率 " + acc + "%", 13, H.SUB);
        meta.setPadding(0, H.dp(this, 6), 0, H.dp(this, 10));
        card.addView(meta);

        card.addView(progressBar(b.count == 0 ? 0 : Math.min(1f, b.answered / (float) b.count)), H.lp(ViewGroup.LayoutParams.MATCH_PARENT, H.dp(this, 6)));

        card.setOnClickListener(v -> startQuiz(QuizActivity.MODE_BANK, b.id, false, -1));
        card.setOnLongClickListener(v -> {
            new AlertDialog.Builder(this).setTitle(b.name)
                    .setItems(new String[]{"从头开始刷", b.frozen ? "取消冻结" : "冻结题库"}, (d, w) -> {
                        if (w == 0) startQuiz(QuizActivity.MODE_BANK, b.id, true, -1);
                        else {
                            try {
                                b.json.put("frozen", !b.frozen);
                                db.putBank(b.json);
                                reload();
                            } catch (Exception ignored) { }
                        }
                    }).show();
            return true;
        });
        return card;
    }

    private View progressBar(float ratio) {
        LinearLayout track = new LinearLayout(this);
        track.setBackground(H.round(0xFFEDF0F5, 4, this));
        View fill = new View(this);
        fill.setBackground(H.round(H.BLUE, 4, this));
        track.addView(fill, H.lp(0, ViewGroup.LayoutParams.MATCH_PARENT, Math.max(0f, ratio)));
        return track;
    }

    /* ================= 顺序 ================= */

    private View pageSeq() {
        LinearLayout box = H.col(this);
        box.addView(H.titleBar(this, "顺序刷题", null));
        ScrollView sv = new ScrollView(this);
        LinearLayout list = H.col(this);
        list.setPadding(H.dp(this, 12), H.dp(this, 12), H.dp(this, 12), H.dp(this, 24));
        TextView hint = H.text(this, "按题号从第 1 题往下连刷，每库独立记进度；答完立刻判对错，回看不跳题。", 12, H.SUB);
        hint.setPadding(H.dp(this, 4), 0, H.dp(this, 4), H.dp(this, 12));
        list.addView(hint);

        for (Db.Bank b : db.banks()) {
            if (b.frozen) continue;
            list.addView(seqCard(b));
        }
        sv.addView(list);
        box.addView(sv, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        return box;
    }

    private View seqCard(final Db.Bank b) {
        int[] p = seqProgress(b.id);
        LinearLayout card = H.col(this);
        card.setBackground(H.round(0xFFFFFFFF, 16, this));
        card.setPadding(H.dp(this, 16), H.dp(this, 14), H.dp(this, 16), H.dp(this, 14));
        LinearLayout.LayoutParams clp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.bottomMargin = H.dp(this, 10);
        card.setLayoutParams(clp);

        LinearLayout head = H.row(this);
        TextView name = H.text(this, b.name, 16, H.INK);
        name.setTypeface(name.getTypeface(), Typeface.BOLD);
        head.addView(name, H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        head.addView(H.text(this, p[0] > 0 ? "继续 ›" : "开始 ›", 13, H.BLUE));
        card.addView(head);

        String sub = p[0] > 0
                ? (p[0] >= b.count ? "已刷到最后一题 · 答对 " + p[1] + " · 答错 " + p[2]
                    : "已刷到第 " + (p[0] + 1) + " / " + b.count + " 题 · 答对 " + p[1] + " · 答错 " + p[2])
                : "未开始 · 共 " + b.count + " 题";
        TextView meta = H.text(this, sub, 13, H.SUB);
        meta.setPadding(0, H.dp(this, 6), 0, H.dp(this, 10));
        card.addView(meta);

        card.addView(progressBar(b.count == 0 ? 0 : Math.min(1f, p[0] / (float) b.count)), H.lp(ViewGroup.LayoutParams.MATCH_PARENT, H.dp(this, 5)));

        card.setOnClickListener(v -> startQuiz(QuizActivity.MODE_SEQ, b.id, false, -1));
        card.setOnLongClickListener(v -> {
            new AlertDialog.Builder(this).setTitle(b.name + " · 顺序刷题")
                    .setItems(new String[]{"继续", "从头刷（清空进度）"}, (d, w) -> {
                        if (w == 0) startQuiz(QuizActivity.MODE_SEQ, b.id, false, -1);
                        else new AlertDialog.Builder(this).setMessage("清空这个库的顺序进度，从第 1 题重新开始？")
                                .setNegativeButton("取消", null)
                                .setPositiveButton("从头刷", (d2, w2) -> {
                                    db.getWritableDatabase().delete("meta", "k=?", new String[]{seqKey(b.id)});
                                    startQuiz(QuizActivity.MODE_SEQ, b.id, true, -1);
                                }).show();
                    }).show();
            return true;
        });
        return card;
    }

    private String seqKey(String bankId) { return "nativeSeq:" + bankId; }

    /** [已答到的题号, 答对, 答错] */
    private int[] seqProgress(String bankId) {
        String v = db.getMeta(seqKey(bankId));
        int[] p = new int[3];
        if (v == null || v.isEmpty()) return p;
        try {
            org.json.JSONObject o = new org.json.JSONObject(v);
            p[0] = o.optInt("index", 0);
            p[1] = o.optInt("correct", 0);
            p[2] = o.optInt("wrong", 0);
        } catch (Exception ignored) { }
        return p;
    }

    /* ================= 复习 ================= */

    private View pageReview() {
        LinearLayout box = H.col(this);
        box.addView(H.titleBar(this, "复习", null));
        ScrollView sv = new ScrollView(this);
        LinearLayout list = H.col(this);
        list.setPadding(H.dp(this, 12), H.dp(this, 12), H.dp(this, 12), H.dp(this, 24));

        int wrong = db.wrongQuestions().size();
        int star = db.starIds().size();
        list.addView(entryCard("错题本", wrong + " 题 · 最近一次答错的题", () -> startQuiz(QuizActivity.MODE_WRONG, null, false, -1)));
        list.addView(entryCard("收藏夹", star + " 题 · 手动收藏的题", () -> startQuiz(QuizActivity.MODE_STAR, null, false, -1)));

        sv.addView(list);
        box.addView(sv, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        return box;
    }

    private View entryCard(String title, String sub, Runnable click) {
        LinearLayout card = H.col(this);
        card.setBackground(H.round(0xFFFFFFFF, 16, this));
        card.setPadding(H.dp(this, 16), H.dp(this, 16), H.dp(this, 16), H.dp(this, 16));
        LinearLayout.LayoutParams clp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.bottomMargin = H.dp(this, 10);
        card.setLayoutParams(clp);
        TextView t = H.text(this, title, 16, H.INK);
        t.setTypeface(t.getTypeface(), Typeface.BOLD);
        card.addView(t);
        TextView s = H.text(this, sub, 13, H.SUB);
        s.setPadding(0, H.dp(this, 6), 0, 0);
        card.addView(s);
        card.setOnClickListener(v -> click.run());
        return card;
    }

    /* ================= 统计 ================= */

    private View pageStats() {
        LinearLayout box = H.col(this);
        box.addView(H.titleBar(this, "统计", null));
        ScrollView sv = new ScrollView(this);
        LinearLayout list = H.col(this);
        list.setPadding(H.dp(this, 12), H.dp(this, 12), H.dp(this, 12), H.dp(this, 24));

        Db.Summary s = db.summary();
        int totalQ = totalQuestions();
        int cover = totalQ == 0 ? 0 : Math.round(s.answered * 100f / totalQ);

        LinearLayout top = H.col(this);
        top.setBackground(H.round(0xFFFFFFFF, 16, this));
        top.setPadding(H.dp(this, 16), H.dp(this, 16), H.dp(this, 16), H.dp(this, 16));
        TextView t1 = H.text(this, "已练 " + s.answered + " / " + totalQ + " 题（覆盖 " + cover + "%）", 16, H.INK);
        t1.setTypeface(t1.getTypeface(), Typeface.BOLD);
        top.addView(t1);
        TextView acc = H.text(this, "正确率 " + (s.answered == 0 ? 0 : Math.round(s.correct * 100f / s.answered)) + "% · 记录 " + db.recordCount() + " 次 · 今日 " + s.today + " 题", 13, H.SUB);
        acc.setPadding(0, H.dp(this, 8), 0, 0);
        top.addView(acc);
        LinearLayout.LayoutParams tlp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tlp.bottomMargin = H.dp(this, 10);
        top.setLayoutParams(tlp);
        list.addView(top);

        list.addView(weekCard(s));
        list.addView(bankProgressCard());

        sv.addView(list);
        box.addView(sv, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        return box;
    }

    private View weekCard(Db.Summary s) {
        LinearLayout card = H.col(this);
        card.setBackground(H.round(0xFFFFFFFF, 16, this));
        card.setPadding(H.dp(this, 16), H.dp(this, 16), H.dp(this, 16), H.dp(this, 14));
        LinearLayout.LayoutParams clp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.bottomMargin = H.dp(this, 10);
        card.setLayoutParams(clp);

        TextView t = H.text(this, "近 7 天", 15, H.INK);
        t.setTypeface(t.getTypeface(), Typeface.BOLD);
        card.addView(t);

        int max = 1;
        for (int v : s.last7) max = Math.max(max, v);
        LinearLayout bars = H.row(this);
        bars.setGravity(Gravity.BOTTOM);
        bars.setPadding(0, H.dp(this, 14), 0, 0);
        for (int i = 0; i < 7; i++) {
            LinearLayout col = H.col(this);
            col.setGravity(Gravity.CENTER_HORIZONTAL);
            View b = new View(this);
            b.setBackground(H.round(i == 6 ? H.BLUE : 0xFFBFD0FF, 4, this));
            int hgt = H.dp(this, 8) + (int) (H.dp(this, 66) * (s.last7[i] / (float) max));
            col.addView(b, H.lp(H.dp(this, 14), hgt));
            TextView n = H.text(this, String.valueOf(s.last7[i]), 11, H.SUB);
            n.setPadding(0, H.dp(this, 4), 0, 0);
            col.addView(n);
            bars.addView(col, H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        }
        card.addView(bars);

        TextView foot = H.text(this, "本周 " + s.week + " 题 · 正确率 " + (s.week == 0 ? 0 : Math.round(s.weekCorrect * 100f / s.week)) + "%", 12, H.SUB);
        foot.setPadding(0, H.dp(this, 10), 0, 0);
        card.addView(foot);
        return card;
    }

    private View bankProgressCard() {
        LinearLayout card = H.col(this);
        card.setBackground(H.round(0xFFFFFFFF, 16, this));
        card.setPadding(H.dp(this, 16), H.dp(this, 16), H.dp(this, 16), H.dp(this, 10));
        TextView t = H.text(this, "各库进度", 15, H.INK);
        t.setTypeface(t.getTypeface(), Typeface.BOLD);
        card.addView(t);
        Map<String, int[]> stat = db.bankStats();
        for (Db.Bank b : db.banks()) {
            int[] p = stat.get(b.id);
            int done = p == null ? 0 : p[0];
            LinearLayout line = H.col(this);
            line.setPadding(0, H.dp(this, 10), 0, 0);
            LinearLayout head = H.row(this);
            head.addView(H.text(this, b.name, 13, H.INK), H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            head.addView(H.text(this, done + "/" + b.count, 12, H.SUB));
            line.addView(head);
            line.addView(progressBar(b.count == 0 ? 0 : Math.min(1f, done / (float) b.count)), H.lp(ViewGroup.LayoutParams.MATCH_PARENT, H.dp(this, 4)));
            card.addView(line);
        }
        return card;
    }

    /* ================= 我的 ================= */

    private View pageMe() {
        LinearLayout box = H.col(this);
        box.addView(H.titleBar(this, "我的", null));
        ScrollView sv = new ScrollView(this);
        LinearLayout list = H.col(this);
        list.setPadding(H.dp(this, 12), H.dp(this, 12), H.dp(this, 12), H.dp(this, 24));

        LinearLayout info = H.col(this);
        info.setBackground(H.round(0xFFFFFFFF, 16, this));
        info.setPadding(H.dp(this, 16), H.dp(this, 16), H.dp(this, 16), H.dp(this, 16));
        TextView title = H.text(this, "刷题宝 · 原生版 " + BuildConfig.VERSION_NAME, 16, H.INK);
        title.setTypeface(title.getTypeface(), Typeface.BOLD);
        info.addView(title);
        TextView sub = H.text(this, "题库 " + db.banks().size() + " 个 · 题目 " + totalQuestions() + " 题 · 记录 " + db.recordCount() + " 条", 13, H.SUB);
        sub.setPadding(0, H.dp(this, 6), 0, 0);
        info.addView(sub);
        LinearLayout.LayoutParams ilp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ilp.bottomMargin = H.dp(this, 10);
        info.setLayoutParams(ilp);
        list.addView(info);

        list.addView(entryCard("重新导入网页版数据", "把旧版网页里的题库/记录再搬一次（会覆盖原生数据）",
                () -> {
                    Intent mi = new Intent(this, MigrateActivity.class);
                    mi.putExtra(MigrateActivity.EXTRA_THEN_HOME, false);
                    startActivity(mi);
                }));
        list.addView(entryCard("回到网页版（备用）", "旧界面还在；两边数据不互通，仅供救急",
                () -> startActivity(new Intent(this, LegacyActivity.class))));
        list.addView(entryCard("清空练习记录", "题库和错题不会删，只清空作答历史", () -> new AlertDialog.Builder(this)
                .setMessage("确定清空全部练习记录？错题本会一起变空。")
                .setNegativeButton("取消", null)
                .setPositiveButton("清空", (d, w) -> {
                    db.getWritableDatabase().delete("records", null, null);
                    db.getWritableDatabase().execSQL("DELETE FROM sqlite_sequence WHERE name='records'");
                    Toast.makeText(this, "已清空", Toast.LENGTH_SHORT).show();
                    reload();
                }).show()));

        sv.addView(list);
        box.addView(sv, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        return box;
    }

    private int totalQuestions() {
        int n = 0;
        for (Db.Bank b : db.banks()) n += b.count;
        return n;
    }

    /* ================= 通用 ================= */

    private View empty(String msg, View.OnClickListener click) {
        TextView t = H.text(this, msg, 14, H.SUB);
        t.setGravity(Gravity.CENTER);
        t.setPadding(H.dp(this, 20), H.dp(this, 40), H.dp(this, 20), H.dp(this, 40));
        if (click != null) t.setOnClickListener(click);
        return t;
    }

    private void startQuiz(String mode, String bankId, boolean reset, int startIndex) {
        Intent i = new Intent(this, QuizActivity.class);
        i.putExtra(QuizActivity.EXTRA_MODE, mode);
        if (bankId != null) i.putExtra(QuizActivity.EXTRA_BANK, bankId);
        i.putExtra(QuizActivity.EXTRA_RESET, reset);
        i.putExtra(QuizActivity.EXTRA_START, startIndex);
        startActivity(i);
    }

    @Override protected void onResume() {
        super.onResume();
        if (content != null) reload();
    }

    @Override public void onBackPressed() {
        if (tab != 0) { show(0); return; }
        long now = System.currentTimeMillis();
        if (now - lastBack < 2000) { super.onBackPressed(); return; }
        lastBack = now;
        Toast.makeText(this, "再按一次返回退出", Toast.LENGTH_SHORT).show();
    }
}
