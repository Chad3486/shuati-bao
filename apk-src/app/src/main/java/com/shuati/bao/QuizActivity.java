package com.shuati.bao;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 原生答题页。一题一屏、手指滚动、点击即判分，不自动跳题；
 * 回看已答的题只有你点「下一题」才动，不会像网页那样自己往前翻。
 */
public class QuizActivity extends Activity {
    public static final String EXTRA_MODE = "mode";
    public static final String EXTRA_BANK = "bank";
    public static final String EXTRA_RESET = "reset";
    public static final String EXTRA_START = "start";
    public static final String MODE_BANK = "bank";
    public static final String MODE_SEQ = "seq";
    public static final String MODE_WRONG = "wrong";
    public static final String MODE_STAR = "star";

    private static class Ans { String ua; boolean ok; }

    private Db db;
    private String mode = MODE_BANK;
    private String bankId;
    private List<Db.Q> list = new ArrayList<>();
    private final Map<String, Ans> answers = new LinkedHashMap<>();
    private int index = 0;
    private int seqNext = 0;   // 顺序模式：下一条待刷的位置（0 起）

    private LinearLayout body;
    private ScrollView scroll;
    private TextView counter, starBtn, prevBtn, nextBtn;
    private String sessionTitle = "练习";

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        db = Db.get(this);
        mode = getIntent().getStringExtra(EXTRA_MODE);
        if (mode == null) mode = MODE_BANK;
        bankId = getIntent().getStringExtra(EXTRA_BANK);
        boolean reset = getIntent().getBooleanExtra(EXTRA_RESET, false);
        int start = getIntent().getIntExtra(EXTRA_START, -1);

        if (!load(reset, start)) { finish(); return; }
        setContentView(build());
        render();
    }

    /* ---------------- 载入题目与会话 ---------------- */

    private boolean load(boolean reset, int start) {
        if (MODE_WRONG.equals(mode)) {
            list = db.wrongQuestions();
            sessionTitle = "错题本";
            if (list.isEmpty()) { toast("错题本是空的"); return false; }
            index = 0;
            return true;
        }
        if (MODE_STAR.equals(mode)) {
            list = db.starQuestions();
            sessionTitle = "收藏夹";
            if (list.isEmpty()) { toast("还没有收藏的题"); return false; }
            index = 0;
            return true;
        }
        if (bankId == null) return false;
        Db.Bank bank = null;
        for (Db.Bank x : db.banks()) if (x.id.equals(bankId)) bank = x;
        sessionTitle = bank == null ? "练习" : bank.name;
        for (Db.Q q : db.questionsOf(bankId)) if (q.answer != null && !q.answer.isEmpty()) list.add(q);
        if (list.isEmpty()) { toast("这个库还没有带答案的题"); return false; }

        if (MODE_SEQ.equals(mode)) {
            String v = db.getMeta("nativeSeq:" + bankId);
            JSONObject o = null;
            try { if (v != null && !v.isEmpty()) o = new JSONObject(v); } catch (Exception ignored) { }
            if (reset) {
                index = 0;
                db.getWritableDatabase().delete("meta", "k=?", new String[]{"nativeSeq:" + bankId});
            } else if (o != null) {
                seqNext = Math.max(0, o.optInt("index", 0));
                index = Math.min(list.size() - 1, seqNext);
                JSONObject ans = o.optJSONObject("answers");
                if (ans != null) {
                    java.util.Iterator<String> it = ans.keys();
                    while (it.hasNext()) {
                        String qid = it.next();
                        JSONObject a = ans.optJSONObject(qid);
                        if (a == null) continue;
                        Ans s = new Ans();
                        s.ua = a.optString("ua");
                        s.ok = a.optBoolean("ok");
                        answers.put(qid, s);
                    }
                }
            }
            if (start >= 0) index = Math.min(list.size() - 1, start);
            return true;
        }

        /* 单库练习：默认从第一道没做过的题继续 */
        if (reset) {
            index = 0;
        } else {
            Map<String, Boolean> latest = db.latest();
            index = 0;
            for (int i = 0; i < list.size(); i++) {
                if (!latest.containsKey(list.get(i).id)) { index = i; break; }
            }
        }
        if (start >= 0) index = Math.min(list.size() - 1, start);
        return true;
    }

    /* ---------------- 界面骨架 ---------------- */

    private View build() {
        LinearLayout root = H.col(this);
        root.setBackgroundColor(H.BG);

        LinearLayout bar = H.row(this);
        bar.setBackgroundColor(Color.WHITE);
        bar.setPadding(H.dp(this, 12), H.dp(this, 12), H.dp(this, 12), H.dp(this, 10));
        TextView back = H.text(this, "‹", 26, H.INK);
        back.setPadding(H.dp(this, 8), 0, H.dp(this, 10), H.dp(this, 2));
        back.setOnClickListener(v -> finish());
        bar.addView(back);

        LinearLayout mid = H.col(this);
        TextView title = H.text(this, sessionTitle, 15, H.INK);
        title.setTypeface(title.getTypeface(), Typeface.BOLD);
        title.setSingleLine(true);
        mid.addView(title);
        counter = H.text(this, "", 12, H.SUB);
        counter.setPadding(0, H.dp(this, 2), 0, 0);
        mid.addView(counter);
        bar.addView(mid, H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        starBtn = H.text(this, "☆", 22, H.SUB);
        starBtn.setPadding(H.dp(this, 12), 0, H.dp(this, 6), 0);
        starBtn.setOnClickListener(v -> toggleStar());
        bar.addView(starBtn);
        root.addView(bar);

        scroll = new ScrollView(this);
        body = H.col(this);
        body.setPadding(H.dp(this, 14), H.dp(this, 12), H.dp(this, 14), H.dp(this, 20));
        scroll.addView(body);
        root.addView(scroll, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        LinearLayout bottom = H.row(this);
        bottom.setBackgroundColor(Color.WHITE);
        bottom.setPadding(H.dp(this, 12), H.dp(this, 10), H.dp(this, 12), H.dp(this, 12));
        prevBtn = H.text(this, "上一题", 15, H.SUB);
        prevBtn.setGravity(Gravity.CENTER);
        prevBtn.setPadding(0, H.dp(this, 12), 0, H.dp(this, 12));
        prevBtn.setBackground(H.round(0xFFF1F3F7, 12, this));
        prevBtn.setOnClickListener(v -> go(index - 1));
        nextBtn = H.text(this, "下一题", 15, Color.WHITE);
        nextBtn.setGravity(Gravity.CENTER);
        nextBtn.setPadding(0, H.dp(this, 12), 0, H.dp(this, 12));
        nextBtn.setBackground(H.round(H.BLUE, 12, this));
        nextBtn.setOnClickListener(v -> {
            if (index >= list.size() - 1) finishSession(); else go(index + 1);
        });
        LinearLayout.LayoutParams left = H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        left.rightMargin = H.dp(this, 10);
        bottom.addView(prevBtn, left);
        bottom.addView(nextBtn, H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.6f));
        root.addView(bottom, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return root;
    }

    /* ---------------- 渲染一题 ---------------- */

    private void render() {
        if (list.isEmpty()) { finish(); return; }
        Db.Q q = list.get(index);
        counter.setText((index + 1) + " / " + list.size() + " · " + typeName(q.type));
        starBtn.setText(db.starIds().contains(q.id) ? "★" : "☆");
        starBtn.setTextColor(db.starIds().contains(q.id) ? H.WARN : H.SUB);
        prevBtn.setAlpha(index > 0 ? 1f : 0.4f);
        nextBtn.setText(index >= list.size() - 1 ? "结束本组" : "下一题");

        body.removeAllViews();

        /* 进度条 */
        LinearLayout track = new LinearLayout(this);
        track.setBackground(H.round(0xFFE9EDF4, 3, this));
        View fill = new View(this);
        fill.setBackground(H.round(H.BLUE, 3, this));
        track.addView(fill, H.lp(0, ViewGroup.LayoutParams.MATCH_PARENT, (index + 1) / (float) list.size()));
        body.addView(track, H.lp(ViewGroup.LayoutParams.MATCH_PARENT, H.dp(this, 4)));

        /* 题干 */
        LinearLayout stemCard = H.col(this);
        stemCard.setBackground(H.round(Color.WHITE, 16, this));
        stemCard.setPadding(H.dp(this, 16), H.dp(this, 16), H.dp(this, 16), H.dp(this, 16));
        LinearLayout.LayoutParams slp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        slp.topMargin = H.dp(this, 12);
        stemCard.setLayoutParams(slp);
        TextView no = H.text(this, "第 " + (q.no > 0 ? q.no : index + 1) + " 题 · " + bankName(q.bankId), 12, H.SUB);
        stemCard.addView(no);
        TextView stem = H.text(this, "", 16, H.INK);
        stem.setLineSpacing(H.dp(this, 4), 1f);
        stem.setPadding(0, H.dp(this, 10), 0, 0);
        H.setRichText(stem, q.stem, getResources().getDisplayMetrics().widthPixels - H.dp(this, 60));
        stemCard.addView(stem);
        body.addView(stemCard);

        Ans ans = answers.get(q.id);
        boolean answered = ans != null;

        if ("fill".equals(q.type)) renderFill(q, ans, answered);
        else renderOptions(q, ans, answered);

        if (answered) {
            body.addView(resultCard(q, ans));
        }
        scroll.post(() -> scroll.scrollTo(0, 0));
    }

    private void renderOptions(final Db.Q q, final Ans ans, boolean answered) {
        boolean multi = "multi".equals(q.type);
        final List<String> opts = new ArrayList<>(q.options);
        if (opts.isEmpty()) { opts.add("对"); opts.add("错"); }
        final java.util.Set<String> picked = new java.util.LinkedHashSet<>();
        if (!answered && multi) picked.clear();
        if (answered) picked.addAll(splitLetters(ans.ua));

        final Map<String, TextView> boxes = new HashMap<>();
        final Map<String, LinearLayout> rows = new HashMap<>();

        String correct = H.normChoice(q.answer, q.type);

        for (int i = 0; i < opts.size(); i++) {
            final String letter = H.letter(i);
            LinearLayout row = H.row(this);
            row.setPadding(H.dp(this, 14), H.dp(this, 12), H.dp(this, 14), H.dp(this, 12));
            row.setBackground(H.roundStroke(Color.WHITE, H.LINE, 14, this));
            LinearLayout.LayoutParams rlp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rlp.topMargin = H.dp(this, 8);
            row.setLayoutParams(rlp);

            TextView badge = H.text(this, letter, 13, H.SUB);
            badge.setGravity(Gravity.CENTER);
            badge.setBackground(H.round(0xFFF1F3F7, 8, this));
            row.addView(badge, H.lp(H.dp(this, 28), H.dp(this, 28)));

            TextView txt = H.text(this, "", 15, H.INK);
            txt.setPadding(H.dp(this, 10), 0, 0, 0);
            txt.setLineSpacing(H.dp(this, 3), 1f);
            H.setRichText(txt, H.optText(opts.get(i)), getResources().getDisplayMetrics().widthPixels - H.dp(this, 130));
            row.addView(txt, H.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

            boxes.put(letter, badge);
            rows.put(letter, row);

            if (!answered) {
                row.setOnClickListener(v -> {
                    if (multi) {
                        if (picked.contains(letter)) picked.remove(letter); else picked.add(letter);
                        for (String k : rows.keySet()) {
                            boolean on = picked.contains(k);
                            rows.get(k).setBackground(on
                                    ? H.roundStroke(0xFFEAF0FF, H.BLUE, 14, this)
                                    : H.roundStroke(Color.WHITE, H.LINE, 14, this));
                            boxes.get(k).setTextColor(on ? Color.WHITE : H.SUB);
                            boxes.get(k).setBackground(H.round(on ? H.BLUE : 0xFFF1F3F7, 8, this));
                        }
                    } else {
                        StringBuilder sb = new StringBuilder(letter);
                        submit(q, sb.toString());
                    }
                });
            }
            body.addView(row);
        }

        if (multi && !answered) {
            TextView okBtn = H.text(this, "确定答案", 15, Color.WHITE);
            okBtn.setGravity(Gravity.CENTER);
            okBtn.setPadding(0, H.dp(this, 12), 0, H.dp(this, 12));
            okBtn.setBackground(H.round(H.BLUE, 12, this));
            LinearLayout.LayoutParams blp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            blp.topMargin = H.dp(this, 14);
            okBtn.setLayoutParams(blp);
            final java.util.Set<String> sel = picked;
            okBtn.setOnClickListener(v -> {
                if (sel.isEmpty()) { toast("先选至少一个选项"); return; }
                StringBuilder sb = new StringBuilder();
                for (String s : sel) sb.append(s);
                submit(q, sb.toString());
            });
            body.addView(okBtn);
        }

        if (answered) {
            for (Map.Entry<String, LinearLayout> e : rows.entrySet()) {
                String letter = e.getKey();
                boolean isCorrect = correct.contains(letter);
                boolean isPicked = picked.contains(letter);
                LinearLayout row = e.getValue();
                TextView badge = boxes.get(letter);
                if (isCorrect) {
                    row.setBackground(H.roundStroke(0xFFE9F9F0, H.OK, 14, this));
                    badge.setBackground(H.round(H.OK, 8, this));
                    badge.setTextColor(Color.WHITE);
                } else if (isPicked) {
                    row.setBackground(H.roundStroke(0xFFFDECEC, H.BAD, 14, this));
                    badge.setBackground(H.round(H.BAD, 8, this));
                    badge.setTextColor(Color.WHITE);
                } else {
                    row.setBackground(H.roundStroke(Color.WHITE, H.LINE, 14, this));
                }
            }
        }
    }

    private void renderFill(final Db.Q q, final Ans ans, boolean answered) {
        LinearLayout card = H.col(this);
        card.setBackground(H.round(Color.WHITE, 14, this));
        card.setPadding(H.dp(this, 14), H.dp(this, 14), H.dp(this, 14), H.dp(this, 14));
        LinearLayout.LayoutParams clp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.topMargin = H.dp(this, 10);
        card.setLayoutParams(clp);

        final EditText et = new EditText(this);
        et.setHint("在这里填答案，多个空用 ||| 分开");
        et.setTextSize(15);
        et.setTextColor(H.INK);
        et.setHintTextColor(0xFF9CA3AF);
        et.setInputType(InputType.TYPE_CLASS_TEXT);
        et.setImeOptions(EditorInfo.IME_ACTION_DONE);
        et.setBackground(H.roundStroke(0xFFF7F8FB, H.LINE, 10, this));
        et.setPadding(H.dp(this, 12), H.dp(this, 10), H.dp(this, 12), H.dp(this, 10));
        if (answered) { et.setText(ans.ua); et.setEnabled(false); }
        card.addView(et);

        if (!answered) {
            TextView okBtn = H.text(this, "确定", 15, Color.WHITE);
            okBtn.setGravity(Gravity.CENTER);
            okBtn.setPadding(0, H.dp(this, 11), 0, H.dp(this, 11));
            okBtn.setBackground(H.round(H.BLUE, 10, this));
            LinearLayout.LayoutParams blp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            blp.topMargin = H.dp(this, 10);
            okBtn.setLayoutParams(blp);
            okBtn.setOnClickListener(v -> {
                String v2 = et.getText().toString().trim();
                if (v2.isEmpty()) { toast("先填答案"); return; }
                submit(q, v2);
            });
            card.addView(okBtn);
        }
        body.addView(card);
    }

    private View resultCard(Db.Q q, Ans ans) {
        LinearLayout card = H.col(this);
        card.setBackground(H.round(ans.ok ? 0xFFE9F9F0 : 0xFFFDECEC, 14, this));
        card.setPadding(H.dp(this, 14), H.dp(this, 12), H.dp(this, 14), H.dp(this, 12));
        LinearLayout.LayoutParams clp = H.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.topMargin = H.dp(this, 12);
        card.setLayoutParams(clp);

        TextView head = H.text(this, ans.ok ? "✓ 回答正确" : "✗ 回答错误", 15, ans.ok ? H.OK : H.BAD);
        head.setTypeface(head.getTypeface(), Typeface.BOLD);
        card.addView(head);

        if (!ans.ok) {
            TextView right = H.text(this, "正确答案：" + q.answer, 14, H.INK);
            right.setPadding(0, H.dp(this, 6), 0, 0);
            card.addView(right);
        }
        String exp = H.plain(q.explanation);
        if (!exp.isEmpty()) {
            TextView e = H.text(this, "解析：" + exp, 13, H.SUB);
            e.setPadding(0, H.dp(this, 6), 0, 0);
            e.setLineSpacing(H.dp(this, 3), 1f);
            card.addView(e);
        }
        return card;
    }

    /* ---------------- 作答 ---------------- */

    private void submit(Db.Q q, String ua) {
        if (answers.containsKey(q.id)) return;
        boolean ok = H.grade(q, ua);
        Ans a = new Ans();
        a.ua = ua;
        a.ok = ok;
        answers.put(q.id, a);
        db.putRecord(q.id, q.bankId, ok, System.currentTimeMillis());
        if (MODE_SEQ.equals(mode)) {
            seqNext = Math.max(seqNext, Math.min(list.size(), index + 1));
            saveSeq();
        }
        render();
        if (!ok) {
            try {
                if (android.os.Build.VERSION.SDK_INT >= 31) {
                    android.os.VibratorManager vm = (android.os.VibratorManager) getSystemService(VIBRATOR_MANAGER_SERVICE);
                    if (vm != null) vm.getDefaultVibrator().vibrate(30);
                } else {
                    android.os.Vibrator v = (android.os.Vibrator) getSystemService(VIBRATOR_SERVICE);
                    if (v != null) v.vibrate(30);
                }
            } catch (Throwable ignored) { }
        }
    }

    private void saveSeq() {
        int correct = 0, wrong = 0;
        JSONObject ans = new JSONObject();
        try {
            for (Map.Entry<String, Ans> e : answers.entrySet()) {
                if (e.getValue().ok) correct++; else wrong++;
                JSONObject o = new JSONObject();
                o.put("ua", e.getValue().ua);
                o.put("ok", e.getValue().ok);
                ans.put(e.getKey(), o);
            }
            JSONObject root = new JSONObject();
            root.put("index", seqNext);
            root.put("correct", correct);
            root.put("wrong", wrong);
            root.put("answers", ans);
            db.putMeta("nativeSeq:" + bankId, root.toString());
        } catch (Exception ignored) { }
    }

    private void go(int i) {
        if (i < 0 || i >= list.size()) return;
        index = i;
        render();
    }

    private void toggleStar() {
        if (list.isEmpty()) return;
        boolean added = db.starToggle(list.get(index).id);
        toast(added ? "已收藏" : "已取消收藏");
        render();
    }

    private void finishSession() {
        int ok = 0, bad = 0;
        for (Ans a : answers.values()) { if (a.ok) ok++; else bad++; }
        if (MODE_SEQ.equals(mode)) saveSeq();
        new AlertDialog.Builder(this)
                .setTitle("本组结束")
                .setMessage("答对 " + ok + " 题 · 答错 " + bad + " 题")
                .setPositiveButton("回到列表", (d, w) -> finish())
                .setNeutralButton("再做一遍错的", (d, w) -> {
                    List<Db.Q> wrongs = new ArrayList<>();
                    for (Db.Q q : list) {
                        Ans a = answers.get(q.id);
                        if (a != null && !a.ok) wrongs.add(q);
                    }
                    if (wrongs.isEmpty()) { toast("没有错题"); finish(); return; }
                    list = wrongs;
                    answers.clear();
                    index = 0;
                    render();
                })
                .show();
    }

    /* ---------------- 小工具 ---------------- */

    private String bankName(String id) {
        for (Db.Bank b : db.banks()) if (b.id.equals(id)) return b.name;
        return "题库";
    }

    private static java.util.Set<String> splitLetters(String s) {
        java.util.Set<String> set = new java.util.LinkedHashSet<>();
        if (s == null) return set;
        for (char c : s.toUpperCase().toCharArray()) if (c >= 'A' && c <= 'H') set.add(String.valueOf(c));
        return set;
    }

    private static String typeName(String t) {
        if ("multi".equals(t)) return "多选";
        if ("judge".equals(t)) return "判断";
        if ("fill".equals(t)) return "填空";
        return "单选";
    }

    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_SHORT).show(); }

    @Override public void onBackPressed() {
        finish();
    }
}
