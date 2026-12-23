package kr.gct.passbook

import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/*
  껍데기 스스로 업데이트(1.9, 2026-10-30 · 1.18에서 다시 씀, 2026-12-23).

  웹은 들어갈 때마다 새 버전으로 바뀐다(main.jsx). 껍데기(알림 읽기·위젯)는 APK라 여기서 깐다.

  **1.17까지는 사실상 한 번도 스스로 못 깔았다**(사용자: "최신화를 해도 막상 폰에서는 며칠 뒤에나 업데이트 알림이 뜬다").
    · 묻지 않고 깔려면 UPDATE_PACKAGES_WITHOUT_USER_ACTION 선언이 있어야 하는데 없었고, 안드로이드 17은 새 APK가 API 35 이상을
      겨냥해야 하는데 34였다 → 안드로이드가 매번 '사람이 확인해야 함'을 돌려줬다.
    · 그 확인 창은 앱이 보일 때만 띄우는데, 설치는 앱을 벗어날 때 걸었다 → 창이 매번 버려졌다. 벗어났다가 1초 안에 돌아온
      날에만 우연히 떴다. 버려진 설치 작업은 하나씩 쌓였다(50개가 차면 더는 못 만든다).
    · 새 버전 확인도 앱을 열 때 3시간에 한 번뿐이었고, 받다가 끊겨도 '확인함'으로 적어 3시간을 더 기다렸다.

  지금은
    1. **앱을 안 열어도 한 시간에 한 번**(UpdateJob), 그리고 앱을 열 때 배포 주소의 `apk/latest.json`을 본다.
    2. 지금보다 새것이면 받아 두고 sha256을 맞춰 본다(다르면 버린다).
    3. 앱이 안 보일 때 **묻지 않고** 깐다. 쓰는 중에는 안 깐다(앱이 꺼진다) — 벗어나면 그때 깐다.
    4. 그래도 안드로이드가 사람 확인을 요구하면(처음 한 번의 '이 출처 허용' 등) 버리지 않고 **알림**을 띄우고, 앱을 열면 바로 묻는다.
    5. 설정의 '지금 업데이트'(Bridge.updateNow)는 1~3을 그 자리에서 한다.

  서명이 다르면 안드로이드가 거부한다 — 같은 키(passbook.jks)로 만든 것만 깔린다.
  데이터(WebView localStorage)는 덮어 설치라 그대로 남는다.
  **targetSdk를 안드로이드가 요구하는 값 밑으로 두면 다시 묻기 시작한다** — 안드로이드 17은 35, 해마다 하나씩 오른다
  (PackageInstaller.SessionParams.setRequireUserAction 문서).
*/
object Updater {
    private const val PREFS = "updater"
    private const val ACTION_STATUS = "kr.gct.passbook.UPDATE_STATUS"
    private const val JOB_ID = 5101
    private const val JOB_EVERY_MS = 60 * 60 * 1000L
    private const val OPEN_EVERY_MS = 3 * 60 * 1000L        // 앱을 열 때 — 연달아 들락날락할 때만 건너뛴다
    private const val ASK_AGAIN_MS = 6 * 60 * 60 * 1000L    // 한 번 물었으면(취소를 눌렀으면) 열 때마다 조르지 않는다
    private const val LEAVE_DELAY_MS = 4000L                // 벗어날 때 쓰는 백업 파일이 끝난 뒤에 깐다

    private val busy = AtomicBoolean(false)
    @Volatile private var installAt = 0L
    @Volatile private var wantNow = false     // '지금 업데이트'를 눌렀는데 마침 확인하는 중이면, 끝나는 대로 깐다

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun now() = System.currentTimeMillis()

    private fun currentCode(ctx: Context): Long = try {
        ctx.packageManager.getPackageInfo(ctx.packageName, 0).longVersionCode
    } catch (e: Exception) { Long.MAX_VALUE }

    private fun currentName(ctx: Context): String = try {
        ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: ""
    } catch (e: Exception) { "" }

    private fun apkFile(ctx: Context) = File(File(ctx.cacheDir, "update").apply { mkdirs() }, "passbook.apk")

    /* 받아 둔 새 APK가 있으면 그 버전 번호, 없으면 0 */
    private fun readyCode(ctx: Context): Long {
        val code = prefs(ctx).getLong("readyCode", 0)
        return if (code > currentCode(ctx) && apkFile(ctx).exists()) code else 0
    }

    private fun clearReady(ctx: Context) {
        apkFile(ctx).delete()
        prefs(ctx).edit().remove("readyCode").remove("ask").remove("askedAt").apply()
    }

    /* 묻지 않고는 못 깔 때 — 옛 안드로이드, '이 출처 허용' 꺼짐, 지난번에 안드로이드가 사람 확인을 요구함 */
    private fun mustAsk(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < 31 || !ctx.packageManager.canRequestPackageInstalls() || prefs(ctx).getBoolean("ask", false)

    /** 한 시간에 한 번 보는 일을 걸어 둔다. 이미 걸려 있으면 그대로 — 다시 걸면 한 시간을 처음부터 다시 세어, 앱을 자주 여는 폰에선 영영 안 돈다 */
    fun schedule(ctx: Context) {
        try {
            val js = ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
            if (js.getPendingJob(JOB_ID)?.intervalMillis == JOB_EVERY_MS) return
            js.schedule(
                JobInfo.Builder(JOB_ID, ComponentName(ctx, UpdateJob::class.java))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(JOB_EVERY_MS)
                    .setPersisted(true)          // 폰을 껐다 켜도 남는다
                    .build(),
            )
        } catch (e: Exception) { /* 못 걸어도 앱을 열 때는 본다 */ }
    }

    /** 앱을 열 때 — 물어야 깔 수 있는 게 있으면 지금 묻고, 아니면 새 버전이 있는지 본다 */
    fun onForeground(ctx: Context) {
        val app = ctx.applicationContext
        val p = prefs(app)
        if (readyCode(app) > 0 && mustAsk(app)) {
            if (now() - p.getLong("askedAt", 0) > ASK_AGAIN_MS) Thread { install(app) }.start()
            return
        }
        if (now() - p.getLong("checkedAt", 0) < OPEN_EVERY_MS) return
        inBackground(app) { if (readyCode(app) > 0 && mustAsk(app) && MainActivity.visible) install(app) }
    }

    /** 앱을 벗어날 때 — 받아 둔 게 있으면 잠시 뒤 깐다(그 사이 돌아오면 다음에) */
    fun onBackground(ctx: Context) {
        val app = ctx.applicationContext
        if (readyCode(app) <= 0 || mustAsk(app)) return
        Handler(Looper.getMainLooper()).postDelayed({
            if (!MainActivity.visible) Thread { install(app) }.start()
        }, LEAVE_DELAY_MS)
    }

    /** 한 시간에 한 번(UpdateJob) — 앱을 안 열어도 여기서 끝난다 */
    fun onJob(ctx: Context) {
        val app = ctx.applicationContext
        if (!busy.compareAndSet(false, true)) return
        try {
            tryCheck(app)
            if (readyCode(app) <= 0) return
            if (mustAsk(app)) tell(app) else if (!MainActivity.visible) install(app)
        } finally { busy.set(false); ifWanted(app) }
    }

    /** 설정의 '지금 업데이트' — 보고, 받고, 바로 깐다. 까는 순간 앱이 잠깐 닫힌다 */
    fun updateNow(ctx: Context) {
        val app = ctx.applicationContext
        wantNow = true
        inBackground(app) { }
    }

    private fun ifWanted(app: Context) {
        if (!wantNow) return
        wantNow = false
        if (readyCode(app) > 0) install(app, force = true)
    }

    /** 설정 화면에 보일 지금 상태 */
    fun state(ctx: Context): String {
        val p = prefs(ctx)
        return JSONObject()
            .put("version", currentName(ctx)).put("code", currentCode(ctx))
            .put("latest", p.getString("latestName", "") ?: "").put("latestCode", p.getLong("latestCode", 0))
            .put("ready", readyCode(ctx) > 0).put("ask", mustAsk(ctx)).put("busy", busy.get())
            .put("checkedAt", p.getLong("checkedAt", 0)).put("err", p.getString("err", "") ?: "")
            .toString()
    }

    /**
     * 새 버전으로 처음 도는 순간 한 번 — 받아 둔 파일을 치우고, 무엇이 바뀌었는지 소리 없이 한 줄(quiet면 안 띄운다).
     * 부르는 자리가 셋이다: 안드로이드의 '바뀌었다' 신호, 우리 설치 작업의 '성공', 앱을 연 때. 어느 게 먼저 와도 한 번만 한다.
     */
    fun afterUpdate(ctx: Context, quiet: Boolean = false) {
        val p = prefs(ctx)
        val code = currentCode(ctx)
        val seen = p.getLong("seenCode", 0)
        if (seen == code) return
        // 1.17까지는 seenCode가 없었다 — 새 버전을 확인한 적이 있으면(checkedAt) 새로 깐 게 아니라 업데이트다
        val updated = seen > 0 || p.getLong("checkedAt", 0) > 0
        val notes = if (p.getLong("latestCode", 0) == code) p.getString("notes", "") ?: "" else ""
        clearReady(ctx)
        p.edit().putLong("seenCode", code).remove("err").remove("toldCode").apply()
        if (updated && !quiet) Summary.notify(ctx, Summary.CH_DONE, ID_UPDATE, "내돈챙겨줘를 ${currentName(ctx)}로 업데이트했어요", notes.ifBlank { "눌러서 열기" })
        schedule(ctx)
    }

    private fun inBackground(app: Context, then: () -> Unit) {
        if (!busy.compareAndSet(false, true)) return
        Thread {
            try { tryCheck(app); then() } finally { busy.set(false); ifWanted(app) }
        }.start()
    }

    /* 확인에 성공했을 때만 checkedAt을 적는다 — 인터넷이 끊겨 못 본 것을 '봤다'고 적으면 그만큼 더 늦어진다 */
    private fun tryCheck(app: Context) {
        val p = prefs(app)
        try {
            val base = app.getString(R.string.app_url).trimEnd('/')
            val info = JSONObject(open("$base/apk/latest.json?t=${now()}").use { it.readBytes() }.toString(Charsets.UTF_8))
            val code = info.getLong("versionCode")
            val name = info.optString("versionName")
            p.edit().putLong("latestCode", code).putString("latestName", name).putString("notes", info.optString("notes")).apply()
            if (code <= currentCode(app)) {
                if (readyCode(app) > 0) clearReady(app)       // 올렸다가 거둬들인 버전은 안 깐다
            } else if (code != readyCode(app)) download(app, info, code)
            p.edit().putLong("checkedAt", now()).remove("err").apply()
        } catch (e: Exception) {
            p.edit().putString("err", "못 받음: ${e.message ?: e.javaClass.simpleName}").apply()
        }
    }

    private fun download(app: Context, info: JSONObject, code: Long) {
        val part = File(apkFile(app).parentFile, "passbook.apk.part")
        val md = MessageDigest.getInstance("SHA-256")
        open(info.getString("url")).use { input ->
            part.outputStream().use { out ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    md.update(buf, 0, n); out.write(buf, 0, n)
                }
            }
        }
        val sha = md.digest().joinToString("") { "%02x".format(it) }
        if (!sha.equals(info.getString("sha256"), ignoreCase = true)) { part.delete(); throw IllegalStateException("받은 파일이 다름") }
        apkFile(app).delete()
        if (!part.renameTo(apkFile(app))) throw IllegalStateException("파일을 못 옮김")
        prefs(app).edit().putLong("readyCode", code).remove("ask").remove("askedAt").apply()
    }

    private fun open(url: String): java.io.InputStream {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 15000
        c.readTimeout = 60000
        c.useCaches = false
        c.instanceFollowRedirects = true   // GitHub 릴리스 파일은 다른 주소로 한 번 넘긴다
        if (c.responseCode !in 200..299) { val r = c.responseCode; c.disconnect(); throw IllegalStateException("HTTP $r") }
        return c.inputStream
    }

    @Synchronized
    private fun install(ctx: Context, force: Boolean = false) {
        if (!force && now() - installAt < 20_000) return   // 벗어남과 주기 확인이 겹쳐도 한 번만
        installAt = now()
        try {
            val pi = ctx.packageManager.packageInstaller
            // 답을 못 받고 남은 예전 설치 작업을 치운다 — 하나에 앱 크기만큼 자리를 먹고, 50개가 차면 새로 못 만든다
            for (s in pi.mySessions) try { pi.abandonSession(s.sessionId) } catch (e: Exception) { }
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(ctx.packageName)
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            val id = pi.createSession(params)
            pi.openSession(id).use { s ->
                val f = apkFile(ctx)
                s.openWrite("passbook.apk", 0, f.length()).use { out -> f.inputStream().use { it.copyTo(out) }; s.fsync(out) }
                val intent = Intent(ctx, UpdateReceiver::class.java).setAction(ACTION_STATUS)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                s.commit(PendingIntent.getBroadcast(ctx, 0, intent, flags).intentSender)
            }
        } catch (e: Exception) {
            prefs(ctx).edit().putString("err", "못 깖: ${e.message ?: e.javaClass.simpleName}").apply()
        }
    }

    private const val ID_UPDATE = 4003

    /* 사람이 한 번 눌러야 깔 수 있을 때 — 같은 버전으로 두 번 울리지 않는다. 누르면 앱이 열리면서 '업데이트할까요?'가 뜬다 */
    private fun tell(ctx: Context) {
        val code = readyCode(ctx)
        val p = prefs(ctx)
        if (code <= 0 || p.getLong("toldCode", 0) == code) return
        p.edit().putLong("toldCode", code).remove("askedAt").apply()   // 알림을 눌러 들어오면 바로 묻는다
        Summary.notify(ctx, Summary.CH_UPDATE, ID_UPDATE, "내돈챙겨줘 새 버전 ${p.getString("latestName", "")}이 준비됐어요", "눌러서 업데이트하세요 — 기록은 그대로 있어요")
    }

    /* 설치 결과 */
    class UpdateReceiver : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val p = prefs(context)
            when (val st = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    p.edit().putBoolean("ask", true).apply()
                    val confirm = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                    else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
                    val shown = confirm != null && MainActivity.visible &&
                        try { context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true } catch (e: Exception) { false }
                    // 물은 때를 적어 둔다 — 안 그러면 '취소'를 누르고 앱으로 돌아오는 순간 또 묻는다
                    if (shown) p.edit().putLong("askedAt", now()).putLong("toldCode", readyCode(context)).apply()
                    else tell(context)   // 예전엔 여기서 버렸다 — 앱을 열면 다시 묻는다
                }
                PackageInstaller.STATUS_SUCCESS -> afterUpdate(context)   // 이 신호는 새 버전이 받는다
                PackageInstaller.STATUS_FAILURE_ABORTED -> p.edit().putString("err", "취소함").apply()
                else -> {
                    p.edit().putString("err", "못 깖($st): ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""}").apply()
                    // 파일이 이상하거나 이 폰에 안 맞는 것이면 다음에 새로 받는다
                    if (st == PackageInstaller.STATUS_FAILURE_INVALID || st == PackageInstaller.STATUS_FAILURE_CONFLICT) clearReady(context)
                }
            }
        }
    }
}

/** 앱을 안 열어도 한 시간에 한 번 새 버전을 본다(Updater.schedule) */
class UpdateJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        Thread { try { Updater.onJob(applicationContext) } finally { jobFinished(params, false) } }.start()
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean = false
}
