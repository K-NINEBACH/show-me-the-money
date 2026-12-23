package kr.gct.passbook

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

/*
  **크기별 홈 화면 위젯**(1.8, 2026-10-12) — 차선생 위젯처럼 한 가지 그리기 코드를 크기 칸마다 이름만 달리해 쓴다.
    2×2 · 5칸 한 줄(5×1) · 5×2 기본 · 5×3 식 보기 · 5×4 전부
  기존 3×1(SummaryWidget)은 그대로 둔다 — 이미 놓인 위젯이 끊기지 않게.

  **숫자는 여기서 만들지 않는다.** 웹이 넘긴 요약(Summary)을 글자로 옮기기만 한다. 상태 문구(여유·빠듯·모자람)도
  웹이 정해 넘긴 것을 그대로 쓴다 — 위젯이 따로 판단하면 홈은 '빠듯'인데 위젯은 '여유'가 된다.
  옛 요약(1.7 이하가 넘긴 것)엔 식 값이 없어서, 없는 줄은 숨긴다.
*/
open class SizedWidget(private val kind: String) : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        for (id in ids) draw(context, manager, id, kind)
    }

    companion object {
        private val CLASSES = listOf(
            WidgetS22::class.java, WidgetW51::class.java, WidgetW52::class.java, WidgetW53::class.java, WidgetW54::class.java,
        )

        fun refresh(ctx: Context) {
            val manager = AppWidgetManager.getInstance(ctx) ?: return
            for (cls in CLASSES) {
                val ids = try { manager.getAppWidgetIds(ComponentName(ctx, cls)) } catch (e: Exception) { continue }
                val kind = when (cls) {
                    WidgetS22::class.java -> "22"; WidgetW51::class.java -> "51"; WidgetW52::class.java -> "52"
                    WidgetW53::class.java -> "53"; else -> "54"
                }
                for (id in ids) draw(ctx, manager, id, kind)
            }
        }

        fun count(ctx: Context): Int = try {
            val manager = AppWidgetManager.getInstance(ctx)
            CLASSES.sumOf { manager.getAppWidgetIds(ComponentName(ctx, it)).size }
        } catch (e: Exception) { 0 }

        private const val GOOD = 0xFF2F6B10.toInt()
        private const val WARN = 0xFFB45F06.toInt()
        private const val DANGER = 0xFFB2322C.toInt()
        private const val MUTED = 0xFF7A7266.toInt()

        private fun layoutOf(kind: String) = when (kind) {
            "22" -> R.layout.widget_w22
            "51" -> R.layout.widget_w51
            "52" -> R.layout.widget_w52
            "53" -> R.layout.widget_w53
            else -> R.layout.widget_w54
        }

        private fun signedWon(n: Long, plus: Boolean): String =
            (if (plus) "+" else "−") + Summary.won(Math.abs(n))

        private fun draw(ctx: Context, manager: AppWidgetManager, id: Int, kind: String) {
            try { manager.updateAppWidget(id, views(ctx, manager, id, kind)) } catch (e: Exception) { /* 못 그려도 앱은 돈다 */ }
        }

        /* 위젯 그림 — 시험판의 미리보기 화면(src/debug)도 이걸 그대로 쓴다 */
        internal fun views(ctx: Context, manager: AppWidgetManager, id: Int, kind: String): RemoteViews {
            val v = RemoteViews(ctx.packageName, layoutOf(kind))
            val s: JSONObject? = Summary.current(ctx)   // 저장된 날이 지났으면 오늘 기준으로(1.18)
            val rolled = Summary.rolled(s)
            val hasBar = kind == "22" || kind == "52" || kind == "54"
            val hasToday = kind == "52" || kind == "54"
            val hasPill = kind == "52" || kind == "54"
            val hasSub = kind != "22"
            val rowCount = when (kind) { "53" -> 4; "54" -> 5; else -> 0 }

            if (kind == "52") {
                // 5×2는 1.15에서 모양이 바뀌었다(오른쪽 네 줄 + 최근 7일 막대) — 따로 그린다
                if (s != null && Summary.spentFocus(s)) {
                    drawSpent(ctx, v, s, kind, hasBar, hasToday, hasPill, hasSub, 4)
                    v.setViewVisibility(R.id.w_week, View.GONE); v.setViewVisibility(R.id.r3_dd, View.GONE); v.setViewVisibility(R.id.r4_btn, View.GONE)
                    v.setTextViewText(R.id.w_today_r, "")
                } else draw52(ctx, manager, id, v, s)
                click(ctx, v)
                return v
            }

            if (s != null && Summary.spentFocus(s)) {
                drawSpent(ctx, v, s, kind, hasBar, hasToday, hasPill, hasSub, rowCount)
                click(ctx, v)
                return v
            }

            if (s == null || !s.optBoolean("hasPay", false)) {
                v.setTextViewText(R.id.w_title, "내 돈 챙겨줘")
                v.setTextViewText(R.id.w_amount, "—")
                val msg = if (s == null) "앱을 한 번 열어 주세요" else "설정에서 월급을 적어 주세요"
                if (kind == "22") v.setTextViewText(R.id.w_status, msg)
                else if (hasSub) v.setTextViewText(R.id.w_sub, msg)
                if (hasPill) v.setTextViewText(R.id.w_status, "")
                if (hasToday) v.setViewVisibility(R.id.w_today, View.GONE)
                if (hasBar) { v.setViewVisibility(R.id.w_bar_ok, View.GONE); v.setViewVisibility(R.id.w_bar_over, View.GONE) }
                for (i in 1..rowCount) v.setViewVisibility(rowId(i), View.GONE)
                click(ctx, v)
                return v
            }

            val can = s.optLong("canSpend", 0L)
            val per = s.optLong("perDay", 0L)
            val left = s.optInt("daysLeft", 0)
            val hasEq = s.has("today")
            val today = s.optLong("today", 0L)
            val short = can < 0
            val over = per > 0 && today > per
            val state = s.optString("state", if (short) "danger" else "good")
            val color = when (state) { "danger" -> DANGER; "warn" -> WARN; else -> GOOD }
            val head = if (rolled) "앱을 열면 새 달로" else s.optString("head", "")

            v.setTextViewText(R.id.w_title, if (rolled) "${Summary.savedMonth(s)} 말 기준 남은 돈" else if (short) "월급 들어와도 모자라는 돈" else "이번 달 더 써도 되는 돈")
            v.setTextViewText(R.id.w_amount, (if (short) "-" else "") + Summary.won(Math.abs(can)))
            v.setTextColor(R.id.w_amount, if (short) DANGER else 0xFF1D241C.toInt()) // 1.17: 5×2처럼 큰 숫자는 짙은 글자, 모자랄 때만 빨강
            v.setTextViewText(R.id.w_per, if (short || rolled) "" else "하루 ${Summary.won(per)}")

            // 아래 작은 줄 — 말일까지 N일 · (낡았으면 N일 전 기준) · 결제일이 일주일 안이면 "10/12(내일) … 나가요"
            if (hasSub) {
                val due = Summary.dueLineOrNull(ctx)?.let { " · $it" } ?: ""
                v.setTextViewText(R.id.w_sub, (if (rolled) "앱을 열면 새 달 숫자로 바뀌어요" else "말일까지 ${left}일${Summary.staleTag(ctx)}") + due)
            }

            if (hasToday) {
                v.setTextViewText(
                    R.id.w_today,
                    if (!hasEq || rolled) "" else if (per <= 0) "오늘 ${Summary.won(today)} · 오늘 쓸 몫이 없어요"
                    else "오늘 ${Summary.won(today)} / 하루 몫 ${Summary.won(per)} · " +
                        (if (over) "${Summary.won(today - per)} 더 썼어요" else "${Summary.won(per - today)} 남았어요"),
                )
                v.setTextColor(R.id.w_today, MUTED)
            }
            if (hasBar) {
                val show = hasEq && per > 0 && !rolled
                val pct = if (per > 0) Math.min(100L, today * 100 / per).toInt() else 0
                v.setViewVisibility(R.id.w_bar_ok, if (show && !over) View.VISIBLE else View.GONE)
                v.setViewVisibility(R.id.w_bar_over, if (show && over) View.VISIBLE else View.GONE)
                v.setProgressBar(R.id.w_bar_ok, 100, pct, false)
            }
            if (kind == "22") {
                v.setTextViewText(R.id.w_status, if (head.isNotEmpty()) head.removeSuffix("!") else "")
                v.setTextColor(R.id.w_status, color)
            }
            if (hasPill) {
                v.setTextViewText(R.id.w_status, head)
                v.setTextColor(R.id.w_status, color)
                v.setViewVisibility(R.id.w_pill, if (head.isEmpty()) View.GONE else View.VISIBLE)
                v.setInt(R.id.w_pill, "setBackgroundResource",
                    when (state) { "danger" -> R.drawable.w_pill_danger; "warn" -> R.drawable.w_pill_warn; else -> R.drawable.w_pill_good })
            }

            // 식: 통장 + 월급 − 안 낸 카드값 − 고정지출 = 이번 달 더 써도 되는 돈(위 큰 숫자)
            if (rowCount > 0) {
                val rows = ArrayList<Triple<String, Long, Boolean>>()
                if (hasEq) {
                    rows.add(Triple("통장", s.optLong("bank", 0L), true))
                    rows.add(Triple("월급", s.optLong("pay", 0L), true))
                    rows.add(Triple("안 낸 카드값", s.optLong("card", 0L), false))
                    if (rowCount == 4) {
                        rows.add(Triple("고정지출", s.optLong("fixedLeft", 0L) + s.optLong("fixedNext", 0L), false))
                    } else {
                        rows.add(Triple("남은 고정지출", s.optLong("fixedLeft", 0L), false))
                        rows.add(Triple("다음 달 고정지출", s.optLong("fixedNext", 0L), false))
                    }
                }
                for (i in 1..rowCount) {
                    val r = rows.getOrNull(i - 1)
                    if (r == null) { v.setViewVisibility(rowId(i), View.GONE); continue }
                    v.setViewVisibility(rowId(i), View.VISIBLE)
                    v.setTextViewText(labelId(i), r.first)
                    v.setTextViewText(valueId(i), signedWon(r.second, r.third))
                    v.setTextColor(valueId(i), if (r.third) GOOD else DANGER)
                }
            }

            click(ctx, v)
            return v
        }

        /*
          **'쓴 돈' 중심 폰**(1.13, 2026-11-23 — 여자친구). 웹 홈 SpentHero와 같은 줄 순서:
          큰 숫자 = 이번 달 쓴 돈 · 오른쪽 작게 오늘 · 알약 = 지난달 같은 날 비교(더 썼으면 빨강) ·
          식 칸(5×3·5×4) = 카드 / 현금·이체 / 나간 고정지출(셋 합 = 큰 숫자) + 더 써도 되는 돈. 막대는 숨긴다(하루 몫 기준이라).
        */
        private const val INK = 0xFF1D241C.toInt()
        private fun drawSpent(ctx: Context, v: RemoteViews, s: JSONObject, kind: String,
                              hasBar: Boolean, hasToday: Boolean, hasPill: Boolean, hasSub: Boolean, rowCount: Int) {
            val today = s.optLong("today", 0L)
            val diff = Summary.diffText(s)
            val more = Summary.diffMore(s)
            v.setTextViewText(R.id.w_title, Summary.spentTitle(s))
            v.setTextViewText(R.id.w_amount, Summary.won(s.optLong("spent", 0L)))
            v.setTextColor(R.id.w_amount, INK)
            v.setTextViewText(R.id.w_per, "오늘 ${Summary.won(today)}")
            if (hasSub) {
                val can = if (s.optBoolean("hasPay", false)) s.optLong("canSpend", 0L) else null
                val canTxt = when { can == null -> ""; can < 0 -> "월급으로 ${Summary.won(-can)} 모자라요"; else -> "더 써도 되는 돈 ${Summary.won(can)}" }
                val due = Summary.dueLineOrNull(ctx)?.let { " · $it" } ?: ""
                // 5×1은 알약 칸이 없어서 비교를 이 줄에 넣는다
                val head = if (!hasPill && kind != "22" && diff != null) "$diff · " else ""
                v.setTextViewText(R.id.w_sub, (head + canTxt + Summary.staleTag(ctx) + due).removePrefix(" · "))
            }
            if (hasToday) {
                v.setTextViewText(R.id.w_today, "하루 평균 ${Summary.won(s.optLong("avgDay", 0L))}(고정지출 뺌)")
                v.setTextColor(R.id.w_today, MUTED)
            }
            if (hasBar) { v.setViewVisibility(R.id.w_bar_ok, View.GONE); v.setViewVisibility(R.id.w_bar_over, View.GONE) }
            val color = if (more) DANGER else GOOD
            if (kind == "22") {
                v.setTextViewText(R.id.w_status, diff?.replace("지난달 같은 날보다 ", "지난달보다 ") ?: "")
                v.setTextColor(R.id.w_status, color)
            }
            if (hasPill) {
                v.setTextViewText(R.id.w_status, diff ?: "")
                v.setTextColor(R.id.w_status, color)
                v.setViewVisibility(R.id.w_pill, if (diff == null) View.GONE else View.VISIBLE)
                v.setInt(R.id.w_pill, "setBackgroundResource", if (more) R.drawable.w_pill_danger else R.drawable.w_pill_good)
            }
            if (rowCount > 0) {
                val rows = ArrayList<Pair<String, String>>()
                rows.add("카드" to Summary.won(s.optLong("cardSpent", 0L)))
                rows.add("현금·이체" to Summary.won(s.optLong("cashSpent", 0L)))
                rows.add("나간 고정지출" to Summary.won(s.optLong("fixedOut", 0L)))
                if (s.optBoolean("hasPay", false)) {
                    val can = s.optLong("canSpend", 0L)
                    rows.add((if (can < 0) "월급으로 모자람" else "더 써도 되는 돈") to Summary.won(Math.abs(can)))
                }
                for (i in 1..rowCount) {
                    val r = rows.getOrNull(i - 1)
                    if (r == null) { v.setViewVisibility(rowId(i), View.GONE); continue }
                    v.setViewVisibility(rowId(i), View.VISIBLE)
                    v.setTextViewText(labelId(i), r.first)
                    v.setTextViewText(valueId(i), r.second)
                    v.setTextColor(valueId(i), if (i == 4) (if (s.optLong("canSpend", 0L) < 0) DANGER else GOOD) else INK)
                }
            }
        }


        /*
          **5×2(1.15, 2026-12-01)** — 사용자가 고른 'A2 + 최근 7일 막대'. 왼쪽: 제목 · 큰 숫자 · 상태 알약 · 최근 7일 막대(그림) · 오늘 막대와
          '오늘 N원 / 하루 몫 N원'. 오른쪽: 통장(잔액 그대로 bal) · 안 낸 카드값 · 다음 카드 결제일(D-n) · 말일까지.
          알약은 오늘 하루 몫을 넘었으면 '오늘 N원 더 썼어요'(빨강), 아니면 웹이 정한 상태 문구(head). 숫자는 전부 웹이 낸 값.
        */
        private const val INK2 = 0xFF1D241C.toInt()
        private const val RED2 = 0xFFB2322C.toInt()
        private fun draw52(ctx: Context, manager: AppWidgetManager, id: Int, v: RemoteViews, s: JSONObject?) {
            v.setViewVisibility(R.id.w_per, View.GONE)
            v.setViewVisibility(R.id.w_sub, View.GONE)
            if (s == null || !s.optBoolean("hasPay", false)) {
                v.setTextViewText(R.id.w_title, "내 돈 챙겨줘")
                v.setTextViewText(R.id.w_amount, "—")
                v.setTextViewText(R.id.w_status, if (s == null) "앱을 한 번 열어 주세요" else "설정에서 월급을 적어 주세요")
                v.setTextColor(R.id.w_status, WARN)
                v.setInt(R.id.w_pill, "setBackgroundResource", R.drawable.w_pill_warn)
                v.setViewVisibility(R.id.w_week, View.GONE)
                v.setViewVisibility(R.id.w_bar_ok, View.GONE); v.setViewVisibility(R.id.w_bar_over, View.GONE)
                v.setTextViewText(R.id.w_today, ""); v.setTextViewText(R.id.w_today_r, "")
                for (i in 1..4) v.setViewVisibility(rowId(i), View.GONE)
                return
            }
            val trPend = s.optJSONObject("transit")?.let { TransitTaps.pending(ctx, it) * it.optLong("fare", 0L) } ?: 0L
            val can = s.optLong("canSpend", 0L) - trPend
            val per = s.optLong("perDay", 0L)
            val today = s.optLong("today", 0L)
            val short = can < 0
            val over = per > 0 && today > per
            val state = s.optString("state", if (short) "danger" else "good")
            val rolled = Summary.rolled(s)
            v.setTextViewText(R.id.w_title, if (rolled) "${Summary.savedMonth(s)} 말 기준 남은 돈" else (if (short) "월급 들어와도 모자라는 돈" else "이번 달 더 써도 되는 돈") + Summary.staleTag(ctx))
            v.setTextViewText(R.id.w_amount, (if (short) "-" else "") + Summary.won(Math.abs(can)))
            v.setTextColor(R.id.w_amount, if (short) DANGER else INK2)

            val pill = if (rolled) "앱을 열면 새 달 숫자로 바뀌어요" else if (over) "오늘 ${Summary.won(today - per)} 더 썼어요" else s.optString("head", "")
            val pillState = if (rolled) "warn" else if (over) "danger" else state
            v.setViewVisibility(R.id.w_pill, if (pill.isEmpty()) View.GONE else View.VISIBLE)
            v.setTextViewText(R.id.w_status, pill.removeSuffix("!"))
            v.setTextColor(R.id.w_status, when (pillState) { "danger" -> RED2; "warn" -> WARN; else -> GOOD })
            v.setInt(R.id.w_pill, "setBackgroundResource",
                when (pillState) { "danger" -> R.drawable.w_pill_danger; "warn" -> R.drawable.w_pill_warn; else -> R.drawable.w_pill_good })

            val week = s.optJSONArray("week")
            if (week != null && week.length() == 7) {
                val opts = try { manager.getAppWidgetOptions(id) } catch (e: Exception) { null }
                val dm = ctx.resources.displayMetrics.density
                val wDp = opts?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)?.takeIf { it > 0 } ?: 320
                val hDp = opts?.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)?.takeIf { it > 0 } ?: 150
                val bw = ((wDp - 55) * 0.6f).coerceAtLeast(120f)
                val bh = (hDp - 118).toFloat().coerceIn(28f, 120f)
                v.setImageViewBitmap(R.id.w_week, weekBitmap(week, per, (bw * dm).toInt(), (bh * dm).toInt(), dm))
                v.setViewVisibility(R.id.w_week, View.VISIBLE)
            } else v.setViewVisibility(R.id.w_week, View.GONE)

            val show = per > 0 && !rolled
            val pct = if (per > 0) Math.min(100L, today * 100 / per).toInt() else 0
            v.setViewVisibility(R.id.w_bar_ok, if (show && !over) View.VISIBLE else View.GONE)
            v.setViewVisibility(R.id.w_bar_over, if (show && over) View.VISIBLE else View.GONE)
            v.setProgressBar(R.id.w_bar_ok, 100, pct, false)
            v.setTextViewText(R.id.w_today, "오늘 " + Summary.won(today))
            v.setTextViewText(R.id.w_today_r, if (rolled) "" else if (per > 0) "하루 몫 " + Summary.won(per) else "오늘 쓸 몫이 없어요")

            // 오른쪽 네 줄
            val bal = if (s.has("bal")) s.optLong("bal", 0L) else s.optLong("bank", 0L)
            setRow(v, 1, "통장", Summary.won(bal), INK2)
            setRow(v, 2, "안 낸 카드값", "−" + Summary.won(s.optLong("card", 0L) + trPend), RED2)
            val due = s.optJSONObject("due")
            val whenMs = due?.optLong("whenMs", 0L) ?: 0L
            val dDays = if (whenMs > 0) Math.ceil((whenMs - System.currentTimeMillis()) / 86_400_000.0).toInt() else (due?.optInt("days", -1) ?: -1)
            if (due != null && dDays >= 0) {
                val name = due.optString("name").replace(Regex("\\(.*\\)"), "").trim()
                setRow(v, 3, name, due.optString("label"), INK2)
                v.setTextViewText(R.id.r3_dd, if (dDays == 0) "오늘" else "D-" + dDays)
                v.setViewVisibility(R.id.r3_dd, View.VISIBLE)
            } else {
                setRow(v, 3, "남은 고정지출", "−" + Summary.won(s.optLong("fixedLeft", 0L)), RED2)
                v.setViewVisibility(R.id.r3_dd, View.GONE)
            }
            /*
              대중교통 단추(1.16): 요금을 적어 둔 폰이면 넷째 줄이 '대중교통 N번 · 금액 [+ 탔어요]'. 누르면 TransitTaps.Receiver가
              시각을 모아 두고 바로 다시 그린다(웹이 넣기 전까지 횟수·금액·더 써도 되는 돈·카드값을 여기서 미리 더해 보여 준다).
            */
            val tr = s.optJSONObject("transit")
            if (tr != null && tr.optLong("fare", 0L) > 0) {
                val (rides, amount) = TransitTaps.monthNow(ctx, tr)
                /*
                  **'몇 번'이 안 잘리는 자리에**(1.18). 예전엔 왼쪽이 '대중교통 12번', 오른쪽이 금액이라 금액이 다섯 자리가 되자 단추까지 셋이
                  자리를 다 먹어 왼쪽(줄어드는 칸)이 통째로 사라졌다. 횟수를 줄어들지 않는 오른쪽에 두고, 금액은 자리가 남을 때만 왼쪽에 붙인다.
                */
                val wide = (try { manager.getAppWidgetOptions(id)?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) } catch (e: Exception) { 0 } ?: 0) >= 440
                setRow(v, 4, if (wide) "대중교통 " + Summary.won(amount) else "교통", rides.toString() + "번", INK2)
                v.setViewVisibility(R.id.r4_btn, View.VISIBLE)
                v.setOnClickPendingIntent(R.id.r4_btn, PendingIntent.getBroadcast(ctx, 52,
                    Intent(TransitTaps.ACTION).setClass(ctx, TransitTaps.Receiver::class.java),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            } else {
                setRow(v, 4, "말일까지", s.optInt("daysLeft", 0).toString() + "일", INK2)
                v.setViewVisibility(R.id.r4_btn, View.GONE)
            }
        }

        private fun setRow(v: RemoteViews, i: Int, label: String, value: String, color: Int) {
            v.setViewVisibility(rowId(i), View.VISIBLE)
            v.setTextViewText(labelId(i), label)
            v.setTextViewText(valueId(i), value)
            v.setTextColor(valueId(i), color)
        }

        /** 최근 7일 막대 — 높이 = 그날 쓴 돈. 오늘은 하루 몫을 넘었으면 빨강·아니면 초록, 지난 날은 하루 몫을 넘었으면 옅은 빨강 */
        private fun weekBitmap(week: org.json.JSONArray, per: Long, w: Int, h: Int, dm: Float): Bitmap {
            val bmp = Bitmap.createBitmap(w.coerceAtLeast(10), h.coerceAtLeast(10), Bitmap.Config.ARGB_8888)
            val c = Canvas(bmp)
            val label = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF9A9286.toInt(); textSize = 9f * dm; textAlign = Paint.Align.CENTER; typeface = Typeface.DEFAULT }
            val bar = Paint(Paint.ANTI_ALIAS_FLAG)
            val labelH = 12f * dm
            val gap = 5f * dm
            val n = 7
            val bwid = (w - gap * (n - 1)) / n
            var max = per.toFloat()
            for (i in 0 until n) max = Math.max(max, week.optJSONObject(i)?.optLong("v", 0L)?.toFloat() ?: 0f)
            if (max <= 0f) max = 1f
            val top = 1f * dm
            val area = h - labelH - top
            for (i in 0 until n) {
                val o = week.optJSONObject(i) ?: continue
                val value = o.optLong("v", 0L)
                val x = i * (bwid + gap)
                val bhh = Math.max(3f * dm, area * value / max)
                bar.color = when {
                    i == n - 1 -> if (per > 0 && value > per) 0xFFE5484D.toInt() else 0xFF4F9D3A.toInt()
                    per > 0 && value > per -> 0xFFF0A19F.toInt()
                    else -> 0xFFDDD6CA.toInt()
                }
                c.drawRoundRect(RectF(x, top + area - bhh, x + bwid, top + area), 4f * dm, 4f * dm, bar)
                label.color = if (i == n - 1) 0xFF1D241C.toInt() else 0xFF9A9286.toInt()
                c.drawText(o.optString("d"), x + bwid / 2, h - 2f * dm, label)
            }
            return bmp
        }

        private fun rowId(i: Int) = when (i) { 1 -> R.id.r1; 2 -> R.id.r2; 3 -> R.id.r3; 4 -> R.id.r4; else -> R.id.r5 }
        private fun labelId(i: Int) = when (i) { 1 -> R.id.r1_l; 2 -> R.id.r2_l; 3 -> R.id.r3_l; 4 -> R.id.r4_l; else -> R.id.r5_l }
        private fun valueId(i: Int) = when (i) { 1 -> R.id.r1_v; 2 -> R.id.r2_v; 3 -> R.id.r3_v; 4 -> R.id.r4_v; else -> R.id.r5_v }

        private fun click(ctx: Context, v: RemoteViews) {
            v.setOnClickPendingIntent(
                R.id.widget_root,
                PendingIntent.getActivity(
                    ctx, 0, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                ),
            )
        }
    }
}

class WidgetS22 : SizedWidget("22")
class WidgetW51 : SizedWidget("51")
class WidgetW52 : SizedWidget("52")
class WidgetW53 : SizedWidget("53")
class WidgetW54 : SizedWidget("54")
