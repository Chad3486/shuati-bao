package com.shuati.bao;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.text.TextUtils;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 原生版数据层。表结构对齐网页版 IndexedDB：banks / questions / records / meta。
 * 题目、题库整条 JSON 原样存一份（字段多了不用改表），另把常用筛选列单独建列 + 索引。
 */
public class Db extends SQLiteOpenHelper {
    private static final String NAME = "shuati_native.db";
    private static final int VER = 1;
    private static Db inst;

    public static synchronized Db get(Context c) {
        if (inst == null) inst = new Db(c.getApplicationContext());
        return inst;
    }

    private Db(Context c) { super(c, NAME, null, VER); }

    @Override public void onCreate(SQLiteDatabase d) {
        d.execSQL("CREATE TABLE banks(id TEXT PRIMARY KEY, name TEXT, frozen INTEGER DEFAULT 0, json TEXT)");
        d.execSQL("CREATE TABLE questions(id TEXT PRIMARY KEY, bank_id TEXT, seq INTEGER DEFAULT 0, sec_idx INTEGER DEFAULT 0, type TEXT, answer TEXT, json TEXT)");
        d.execSQL("CREATE INDEX idx_q_bank ON questions(bank_id, seq)");
        d.execSQL("CREATE TABLE records(id INTEGER PRIMARY KEY AUTOINCREMENT, qid TEXT, bank_id TEXT, correct INTEGER, time INTEGER)");
        d.execSQL("CREATE INDEX idx_r_bank ON records(bank_id, time)");
        d.execSQL("CREATE INDEX idx_r_qid ON records(qid, time)");
        d.execSQL("CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT)");
    }

    @Override public void onUpgrade(SQLiteDatabase d, int o, int n) { }

    /* ---------------- 写入 ---------------- */

    public void clearAll() {
        SQLiteDatabase d = getWritableDatabase();
        d.beginTransaction();
        try {
            d.delete("banks", null, null);
            d.delete("questions", null, null);
            d.delete("records", null, null);
            d.execSQL("DELETE FROM sqlite_sequence WHERE name='records'");
            d.delete("meta", null, null);
            d.setTransactionSuccessful();
        } finally { d.endTransaction(); }
    }

    public void putBank(JSONObject b) {
        ContentValues cv = new ContentValues();
        cv.put("id", b.optString("id"));
        cv.put("name", b.optString("name"));
        cv.put("frozen", b.optBoolean("frozen") ? 1 : 0);
        cv.put("json", b.toString());
        getWritableDatabase().insertWithOnConflict("banks", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    public void putQuestion(JSONObject q) {
        ContentValues cv = new ContentValues();
        cv.put("id", q.optString("id"));
        cv.put("bank_id", q.optString("bankId"));
        cv.put("seq", q.optInt("no", 0));
        cv.put("sec_idx", q.optInt("secIdx", 0));
        cv.put("type", q.optString("type"));
        cv.put("answer", q.optString("answer"));
        cv.put("json", q.toString());
        getWritableDatabase().insertWithOnConflict("questions", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    public void putRecord(String qid, String bankId, boolean correct, long time) {
        ContentValues cv = new ContentValues();
        cv.put("qid", qid);
        cv.put("bank_id", bankId);
        cv.put("correct", correct ? 1 : 0);
        cv.put("time", time);
        getWritableDatabase().insert("records", null, cv);
    }

    public void putMeta(String k, String v) {
        ContentValues cv = new ContentValues();
        cv.put("k", k);
        cv.put("v", v);
        getWritableDatabase().insertWithOnConflict("meta", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    public String getMeta(String k, String def) {
        Cursor c = getReadableDatabase().rawQuery("SELECT v FROM meta WHERE k=?", new String[]{k});
        String r = def;
        if (c.moveToFirst()) r = c.getString(0);
        c.close();
        return r;
    }

    public String getMeta(String k) { return getMeta(k, null); }

    public boolean hasQuestions() {
        Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM questions", null);
        boolean r = c.moveToFirst() && c.getInt(0) > 0;
        c.close();
        return r;
    }

    /* ---------------- 读题库 ---------------- */

    public static class Bank {
        public String id, name;
        public boolean frozen;
        public int count;          // 题目总数
        public int answered;       // 做过的题数（按最近一次记录）
        public int correct;        // 最近一次答对
        public JSONObject json;
        public List<JSONObject> sections = new ArrayList<>();
    }

    public List<Bank> banks() {
        List<Bank> list = new ArrayList<>();
        Map<String, int[]> stat = bankStats();
        Cursor c = getReadableDatabase().rawQuery("SELECT id,name,frozen,json FROM banks ORDER BY frozen ASC, name", null);
        while (c.moveToNext()) {
            Bank b = new Bank();
            b.id = c.getString(0);
            b.name = c.getString(1);
            b.frozen = c.getInt(2) == 1;
            try {
                b.json = new JSONObject(c.getString(3));
                JSONArray secs = b.json.optJSONArray("sections");
                if (secs != null) for (int i = 0; i < secs.length(); i++) b.sections.add(secs.getJSONObject(i));
            } catch (Exception ignored) { b.json = new JSONObject(); }
            int[] s = stat.get(b.id);
            b.answered = s == null ? 0 : s[0];
            b.correct = s == null ? 0 : s[1];
            b.count = countOf(b.id);
            list.add(b);
        }
        c.close();
        return list;
    }

    private final Map<String, Integer> countCache = new HashMap<>();

    public int countOf(String bankId) {
        Integer cached = countCache.get(bankId);
        if (cached != null) return cached;
        Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM questions WHERE bank_id=?", new String[]{bankId});
        int n = c.moveToFirst() ? c.getInt(0) : 0;
        c.close();
        countCache.put(bankId, n);
        return n;
    }

    /** bankId -> [answered, correct]（每题只算最近一次） */
    public Map<String, int[]> bankStats() {
        Map<String, int[]> out = new LinkedHashMap<>();
        Cursor c = getReadableDatabase().rawQuery(
                "SELECT bank_id, SUM(ok), COUNT(*) FROM (" +
                        " SELECT bank_id, qid, correct AS ok, MAX(time) AS t FROM records GROUP BY qid" +
                        ") GROUP BY bank_id", null);
        while (c.moveToNext()) {
            out.put(c.getString(0), new int[]{c.getInt(2), c.getInt(1)});
        }
        c.close();
        return out;
    }

    /* ---------------- 读题目 ---------------- */

    public static class Q {
        public String id, bankId, type, answer, stem, explanation;
        public int no, secIdx;
        public List<String> options = new ArrayList<>();
        public JSONObject json;
        public String sectionTitle = "";
    }

    public static Q parseQ(JSONObject o) {
        Q q = new Q();
        q.json = o;
        q.id = o.optString("id");
        q.bankId = o.optString("bankId");
        q.no = o.optInt("no", 0);
        q.secIdx = o.optInt("secIdx", 0);
        q.type = o.optString("type", "single");
        q.answer = o.optString("answer");
        q.stem = o.optString("stem");
        q.explanation = o.optString("explanation");
        JSONArray arr = o.optJSONArray("options");
        if (arr != null) for (int i = 0; i < arr.length(); i++) q.options.add(arr.optString(i));
        return q;
    }

    /** 一个库的题，按题号排序 */
    public List<Q> questionsOf(String bankId) {
        List<Q> list = new ArrayList<>();
        Cursor c = getReadableDatabase().rawQuery(
                "SELECT json FROM questions WHERE bank_id=? ORDER BY seq ASC", new String[]{bankId});
        while (c.moveToNext()) {
            try { list.add(parseQ(new JSONObject(c.getString(0)))); } catch (Exception ignored) { }
        }
        c.close();
        return list;
    }

    public List<String> idsOf(String bankId) {
        List<String> list = new ArrayList<>();
        Cursor c = getReadableDatabase().rawQuery("SELECT id FROM questions WHERE bank_id=? ORDER BY seq ASC", new String[]{bankId});
        while (c.moveToNext()) list.add(c.getString(0));
        c.close();
        return list;
    }

    public Q question(String id) {
        Cursor c = getReadableDatabase().rawQuery("SELECT json FROM questions WHERE id=?", new String[]{id});
        Q q = null;
        if (c.moveToFirst()) {
            try { q = parseQ(new JSONObject(c.getString(0))); } catch (Exception ignored) { }
        }
        c.close();
        return q;
    }

    /* ---------------- 记录 ---------------- */

    public static class Rec { public String qid, bankId; public boolean correct; public long time; }

    public List<Rec> records() {
        List<Rec> list = new ArrayList<>();
        Cursor c = getReadableDatabase().rawQuery("SELECT qid,bank_id,correct,time FROM records ORDER BY time ASC", null);
        while (c.moveToNext()) {
            Rec r = new Rec();
            r.qid = c.getString(0); r.bankId = c.getString(1);
            r.correct = c.getInt(2) == 1; r.time = c.getLong(3);
            list.add(r);
        }
        c.close();
        return list;
    }

    /** 每道题最近一次作答：qid -> correct */
    public Map<String, Boolean> latest() {
        Map<String, Boolean> m = new HashMap<>();
        Cursor c = getReadableDatabase().rawQuery(
                "SELECT qid, correct FROM records WHERE id IN (SELECT MAX(id) FROM records GROUP BY qid)", null);
        while (c.moveToNext()) m.put(c.getString(0), c.getInt(1) == 1);
        c.close();
        return m;
    }

    public int recordCount() {
        Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM records", null);
        int n = c.moveToFirst() ? c.getInt(0) : 0;
        c.close();
        return n;
    }

    /** 错题：最近一次答错，且没在 wrongMuted 里 */
    public List<Q> wrongQuestions() {
        Set<String> muted = mutedWrong();
        List<Q> out = new ArrayList<>();
        Cursor c = getReadableDatabase().rawQuery(
                "SELECT json FROM questions WHERE id IN (" +
                        " SELECT qid FROM records WHERE id IN (SELECT MAX(id) FROM records GROUP BY qid) AND correct=0" +
                        ") ORDER BY bank_id, seq", null);
        while (c.moveToNext()) {
            try {
                JSONObject o = new JSONObject(c.getString(0));
                if (!muted.contains(o.optString("id"))) out.add(parseQ(o));
            } catch (Exception ignored) { }
        }
        c.close();
        return out;
    }

    public Set<String> mutedWrong() {
        Set<String> s = new HashSet<>();
        String v = getMeta("wrongMuted");
        if (!TextUtils.isEmpty(v)) {
            try {
                JSONArray a = new JSONArray(v);
                for (int i = 0; i < a.length(); i++) s.add(a.optString(i));
            } catch (Exception ignored) { }
        }
        return s;
    }

    /** 收藏（网页版存在 meta.starIds） */
    public List<Q> starQuestions() {
        List<Q> out = new ArrayList<>();
        for (String id : starIds()) {
            Q q = question(id);
            if (q != null) out.add(q);
        }
        return out;
    }

    public List<String> starIds() {
        List<String> ids = new ArrayList<>();
        String v = getMeta("starIds");
        if (!TextUtils.isEmpty(v)) {
            try {
                JSONArray a = new JSONArray(v);
                for (int i = 0; i < a.length(); i++) ids.add(a.optString(i));
            } catch (Exception ignored) { }
        }
        return ids;
    }

    public boolean starToggle(String qid) {
        List<String> ids = starIds();
        boolean added;
        if (ids.contains(qid)) { ids.remove(qid); added = false; } else { ids.add(qid); added = true; }
        JSONArray a = new JSONArray();
        for (String s : ids) a.put(s);
        putMeta("starIds", a.toString());
        return added;
    }

    /* ---------------- 汇总 ---------------- */

    public static class Summary {
        public int total, answered, correct, today, week, weekCorrect;
        public int[] last7 = new int[7];
        public Map<String, int[]> byDay = new LinkedHashMap<>();
    }

    public Summary summary() {
        Summary s = new Summary();
        long now = System.currentTimeMillis();
        java.util.Calendar cal = java.util.Calendar.getInstance();
        java.text.SimpleDateFormat fmt = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.CHINA);
        Map<String, Boolean> latest = latest();
        s.total = latest.size();
        for (Boolean ok : latest.values()) if (ok) s.correct++;
        s.answered = latest.size();

        String today = fmt.format(new java.util.Date(now));
        Cursor c = getReadableDatabase().rawQuery("SELECT time, correct FROM records", null);
        while (c.moveToNext()) {
            long t = c.getLong(0);
            boolean ok = c.getInt(1) == 1;
            String day = fmt.format(new java.util.Date(t));
            int[] cell = s.byDay.get(day);
            if (cell == null) { cell = new int[2]; s.byDay.put(day, cell); }
            cell[0]++;
            if (ok) cell[1]++;
            if (day.equals(today)) { s.today++; }
            if (now - t < 7L * 86400000L) { s.week++; if (ok) s.weekCorrect++; }
        }
        c.close();
        for (int i = 0; i < 7; i++) {
            java.util.Calendar d = java.util.Calendar.getInstance();
            d.add(java.util.Calendar.DAY_OF_YEAR, -i);
            int[] cell = s.byDay.get(fmt.format(d.getTime()));
            s.last7[6 - i] = cell == null ? 0 : cell[0];
        }
        return s;
    }
}
