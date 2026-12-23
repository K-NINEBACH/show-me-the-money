package kr.gct.passbook

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.os.Bundle
import android.util.Base64
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/*
  시험판 전용 — 위젯을 홈 화면에 꺼내지 않고 크기별로 그려 본다(1.18).
    adb shell am start -n kr.gct.passbook/.WidgetPreviewActivity --es summary <요약 JSON을 base64로>
  요약을 안 주면 지금 저장된 요약으로 그린다. 맨 위 두 줄은 아침 알림 문구다.
*/
class WidgetPreviewActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        intent.getStringExtra("summary")?.let { Summary.save(this, String(Base64.decode(it, Base64.DEFAULT), Charsets.UTF_8)) }
        val ctx = this
        val dm = resources.displayMetrics.density
        val col = LinearLayout(ctx)
        col.orientation = LinearLayout.VERTICAL
        col.setPadding((12 * dm).toInt(), (60 * dm).toInt(), (12 * dm).toInt(), 40)
        val line = Summary.line(ctx)
        val head = TextView(ctx)
        head.textSize = 14f
        head.setTextColor(-1)
        head.text = listOf("[아침 알림] " + (line?.first ?: "없음"), line?.second ?: "").joinToString(System.lineSeparator())
        col.addView(head)
        val m = AppWidgetManager.getInstance(ctx)
        for ((kind, w, h) in listOf(Triple("52", 330, 170), Triple("52", 380, 170), Triple("51", 330, 76), Triple("51", 380, 76), Triple("22", 160, 160), Triple("53", 340, 230), Triple("54", 340, 300))) {
            val box = FrameLayout(ctx)
            box.addView(SizedWidget.views(ctx, m, 0, kind).apply(ctx, box), FrameLayout.LayoutParams((w * dm).toInt(), (h * dm).toInt()))
            col.addView(box, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = (10 * dm).toInt() })
        }
        val scroll = ScrollView(ctx)
        scroll.setBackgroundColor(0xFF4A5A6A.toInt())
        scroll.addView(col)
        setContentView(scroll)
    }
}
