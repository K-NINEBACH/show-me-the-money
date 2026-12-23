package kr.gct.passbook

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.service.notification.NotificationListenerService

/*
  아침 알림을 띄우는 자리와, 폰을 켰을 때 알람을 다시 거는 자리.

  알람은 폰을 끄면 사라진다. 그래서 BOOT_COMPLETED에서 다시 건다 — 앱을 열어야만
  다시 걸리게 두면, 알림을 보고 앱을 여는 흐름이 통째로 끊긴다.
*/
class Daily : BroadcastReceiver() {
    companion object {
        const val ACTION = "kr.gct.passbook.DAILY"
        const val MIDNIGHT = "kr.gct.passbook.MIDNIGHT"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val ctx = context.applicationContext
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                Summary.scheduleDaily(ctx)
                SummaryWidget.refresh(ctx)
                Updater.schedule(ctx)
                if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
                    Updater.afterUpdate(ctx)
                    // 앱이 바뀌면 알림 읽기가 끊긴다. 보통은 안드로이드가 다시 잇지만, 앱을 안 열어도 확실히 이어지게(1.18)
                    try { NotificationListenerService.requestRebind(ComponentName(ctx, PaymentListener::class.java)) } catch (e: Exception) { }
                }
            }
            MIDNIGHT -> SummaryWidget.refresh(ctx)
            else -> {
                Summary.daily(ctx)
                SummaryWidget.refresh(ctx)
            }
        }
    }
}
