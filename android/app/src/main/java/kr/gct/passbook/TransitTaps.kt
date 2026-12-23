package kr.gct.passbook

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/*
  **위젯 대중교통 단추**(껍데기 1.16, 2026-12-02 — 사용자: "위젯에 다는 게 훨씬 편할 듯, 몇 번 탔는지도").
  위젯은 웹 데이터(localStorage)를 못 고친다 → 누른 시각만 여기 모아 두고, 웹이 켜질 때 가져가 넣는다
  (src/lib/transit.js applyWidgetTaps — 이미 넣은 시각은 건너뛰어 두 번 안 들어간다). 넣은 뒤 웹이 ack로 지운다.
  위젯 숫자는 웹이 넘긴 요약(transit)에 아직 안 넘긴 누름을 더해 바로 보여 준다.
*/
object TransitTaps {
    private const val PREF = "transit_taps"
    private const val KEY = "taps"
    const val ACTION = "kr.gct.passbook.TRANSIT_TAP"

    fun list(ctx: Context): List<Long> {
        val raw = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).getString(KEY, "[]") ?: "[]"
        return try { val a = JSONArray(raw); (0 until a.length()).map { a.getLong(it) } } catch (e: Exception) { emptyList() }
    }

    private fun save(ctx: Context, taps: List<Long>) {
        val a = JSONArray(); taps.takeLast(400).forEach { a.put(it) }
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit().putString(KEY, a.toString()).apply()
    }

    // 누름(화면 쪽)과 지우기(웹 쪽)가 겹치면 하나가 다른 하나를 덮어쓴다 — 한 번에 하나씩(1.18)
    @Synchronized
    fun add(ctx: Context) = save(ctx, list(ctx) + System.currentTimeMillis())

    @Synchronized
    fun ack(ctx: Context, upto: Long) = save(ctx, list(ctx).filter { it > upto })

    private fun monthKey(ms: Long): String {
        val c = Calendar.getInstance().apply { timeInMillis = ms }
        return String.format("%04d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1)
    }

    /** 요약(transit)에 아직 안 들어간 이번 달 누름 수 */
    fun pending(ctx: Context, t: JSONObject?): Int {
        val last = t?.optLong("lastMs", 0L) ?: 0L
        val now = monthKey(System.currentTimeMillis())
        return list(ctx).count { it > last && monthKey(it) == now }
    }

    /** 이번 달 탄 횟수·금액(요약 + 아직 안 넘긴 것). 요약이 지난달 것이면 요약 몫은 0 */
    fun monthNow(ctx: Context, t: JSONObject): Pair<Int, Long> {
        val fare = t.optLong("fare", 0L)
        val same = t.optString("month") == monthKey(System.currentTimeMillis())
        val p = pending(ctx, t)
        val rides = (if (same) t.optInt("rides", 0) else 0) + p
        val amount = (if (same) t.optLong("amount", 0L) else 0L) + p * fare
        return rides to amount
    }

    class Receiver : BroadcastReceiver() {
        override fun onReceive(ctx: Context, intent: Intent) {
            if (intent.action != ACTION) return
            val t = Summary.read(ctx)?.optJSONObject("transit") ?: return
            add(ctx)
            SizedWidget.refresh(ctx)
            val (rides, amount) = monthNow(ctx, t)
            try { Toast.makeText(ctx, "대중교통 +" + Summary.won(t.optLong("fare", 0L)) + " · 이번 달 " + rides + "번 " + Summary.won(amount), Toast.LENGTH_SHORT).show() } catch (e: Exception) { }
        }
    }
}
