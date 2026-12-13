package com.shuati.bao;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.text.Html;
import android.text.Spanned;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 原生 UI 的公共零件：颜色、圆角卡片、dp、HTML（含 data:image 图片）渲染。 */
public class H {
    public static final int BLUE = 0xFF1652F0;
    public static final int INK = 0xFF111827;
    public static final int SUB = 0xFF6B7280;
    public static final int LINE = 0xFFE5E7EB;
    public static final int BG = 0xFFF4F6FA;
    public static final int OK = 0xFF12A150;
    public static final int BAD = 0xFFE5484D;
    public static final int WARN = 0xFFF59E0B;

    public static int dp(Context c, float v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, c.getResources().getDisplayMetrics());
    }

    public static GradientDrawable round(int color, float radiusDp, Context c) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(c, radiusDp));
        return g;
    }

    public static GradientDrawable roundStroke(int color, int strokeColor, float radiusDp, Context c) {
        GradientDrawable g = round(color, radiusDp, c);
        g.setStroke(dp(c, 1), strokeColor);
        return g;
    }

    public static TextView text(Context c, String s, float sp, int color) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        return t;
    }

    public static LinearLayout row(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    public static LinearLayout col(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    public static LinearLayout.LayoutParams lp(int w, int h) {
        return new LinearLayout.LayoutParams(w, h);
    }

    public static LinearLayout.LayoutParams lp(int w, int h, float weight) {
        return new LinearLayout.LayoutParams(w, h, weight);
    }

    public static View space(Context c, int hDp) {
        View v = new View(c);
        v.setLayoutParams(lp(ViewGroup.LayoutParams.MATCH_PARENT, dp(c, hDp)));
        return v;
    }

    /** 顶部大标题栏（原生，替代网页 topbar） */
    public static LinearLayout titleBar(Context c, String title, View.OnClickListener back) {
        LinearLayout bar = row(c);
        bar.setBackgroundColor(Color.WHITE);
        bar.setPadding(dp(c, 12), dp(c, 14), dp(c, 12), dp(c, 12));
        if (back != null) {
            TextView b = text(c, "‹", 26, INK);
            b.setGravity(Gravity.CENTER);
            b.setPadding(dp(c, 6), 0, dp(c, 10), dp(c, 2));
            b.setOnClickListener(back);
            bar.addView(b);
        }
        TextView t = text(c, title, 18, INK);
        t.setTypeface(t.getTypeface(), android.graphics.Typeface.BOLD);
        bar.addView(t, lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        bar.setLayoutParams(lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return bar;
    }

    private static final Pattern IMG = Pattern.compile("<img[^>]+src=\"(data:image/[^\"]+)\"", Pattern.CASE_INSENSITIVE);

    /** 题干渲染：支持 <img src="data:image/...">（导入题库里的图），按屏幕宽度等比缩放 */
    public static void setRichText(final TextView tv, String html, final int maxImgWidthPx) {
        if (html == null) html = "";
        boolean hasImg = IMG.matcher(html).find();
        if (!hasImg) {
            tv.setText(fromHtml(html));
            return;
        }
        Html.ImageGetter getter = new Html.ImageGetter() {
            @Override public android.graphics.drawable.Drawable getDrawable(String source) {
                try {
                    int comma = source.indexOf(',');
                    byte[] bytes = Base64.decode(source.substring(comma + 1), Base64.DEFAULT);
                    Bitmap bm = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                    if (bm == null) return null;
                    int w = bm.getWidth(), h = bm.getHeight();
                    if (w > maxImgWidthPx) {
                        h = (int) (h * (float) maxImgWidthPx / w);
                        w = maxImgWidthPx;
                    }
                    android.graphics.drawable.BitmapDrawable d =
                            new android.graphics.drawable.BitmapDrawable(tv.getResources(), Bitmap.createScaledBitmap(bm, w, h, true));
                    d.setBounds(0, 0, w, h);
                    return d;
                } catch (Exception e) {
                    return null;
                }
            }
        };
        tv.setText(fromHtml(html, getter));
    }

    @SuppressWarnings("deprecation")
    private static Spanned fromHtml(String html) {
        if (android.os.Build.VERSION.SDK_INT >= 24) return Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY);
        return Html.fromHtml(html);
    }

    @SuppressWarnings("deprecation")
    private static Spanned fromHtml(String html, Html.ImageGetter g) {
        if (android.os.Build.VERSION.SDK_INT >= 24) return Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY, g, null);
        return Html.fromHtml(html, g, null);
    }

    private static final Pattern TAG = Pattern.compile("<[^>]+>");

    public static String plain(String html) {
        if (html == null) return "";
        String s = IMG.matcher(html).replaceAll("［图］");
        s = TAG.matcher(s).replaceAll("");
        return s.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&").trim();
    }

    /** 选项文本去掉自带的「A. / A、」，字母由界面统一画 */
    private static final Pattern OPT_PREFIX = Pattern.compile("^\\s*[A-Ha-h][.、．)）:：]\\s*");
    public static String optText(String s) {
        if (s == null) return "";
        return plain(OPT_PREFIX.matcher(s).replaceFirst(""));
    }

    public static String letter(int i) { return String.valueOf((char) ('A' + i)); }

    /** 选项字母归一，用于判分：A（A. 可接受的危险）→ A */
    public static String normChoice(String s, String type) {
        String t = s == null ? "" : s.toUpperCase();
        if ("judge".equals(type) && !t.matches(".*[A-B].*")) {
            if (t.startsWith("对") || t.startsWith("正确") || t.startsWith("√") || t.startsWith("是") || t.startsWith("T") || t.startsWith("Y")) return "A";
            if (t.startsWith("错") || t.startsWith("错误") || t.startsWith("×") || t.startsWith("否") || t.startsWith("F") || t.startsWith("N")) return "B";
        }
        Matcher m = Pattern.compile("^[^A-H]*([A-H]{1,5})").matcher(t);
        if (m.find()) return sortLetters(m.group(1));
        String stripped = t.replaceAll("[（(][^（）()]*[）)]", " ");
        Matcher m2 = Pattern.compile("[A-H]{1,5}").matcher(stripped);
        if (m2.find()) return sortLetters(m2.group(0));
        return "";
    }

    private static String sortLetters(String s) {
        char[] cs = s.toCharArray();
        java.util.Arrays.sort(cs);
        return new String(cs);
    }

    public static String normFill(String s) {
        if (s == null) return "";
        return s.replaceAll("[\\s，。、；：\"'？！,.;:'\"?!（）()【】\\[\\]]", "").toLowerCase();
    }

    public static boolean grade(Db.Q q, String userAnswer) {
        if ("fill".equals(q.type)) {
            String[] u = String.valueOf(userAnswer).split("\\|\\|\\|");
            String[] s = String.valueOf(q.answer).split("\\|\\|\\|");
            if (u.length != s.length) return normFill(userAnswer).equals(normFill(q.answer));
            for (int i = 0; i < u.length; i++) if (!normFill(u[i]).equals(normFill(s[i]))) return false;
            return true;
        }
        return normChoice(userAnswer, q.type).equals(normChoice(q.answer, q.type));
    }
}
