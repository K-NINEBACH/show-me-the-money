// 앱(안드로이드 껍데기) 새 버전 — 설정 맨 아래 '앱 버전' 칸과, 사람이 눌러야 할 때만 홈 맨 위에 뜨는 한 줄.
import { useState, useEffect, useRef } from "react";
import { Download } from "lucide-react";
import { useTheme, F, card, tone, primaryBtn } from "../lib/theme";
import { diagnostics, updateState, updateNow, nudgeOldUpdate } from "../lib/native";

/*
  **2026-12-23, 사용자: "최신화를 해도 막상 폰에서는 며칠 뒤에나 업데이트 알림이 뜬다."**

  화면(웹)은 앱을 열 때마다 새것이 되지만, 알림 읽기·위젯이 든 껍데기는 APK라 따로 깔아야 한다. 1.17까지는 새 버전을 받아 놓고도
  못 깔았다(껍데기 Updater.kt 맨 위 설명). 1.18부터는 앱을 안 열어도 한 시간에 한 번 보고, 묻지 않고 깐다. 그래서
    · 1.18 이상: 평소엔 아무것도 안 띄운다. 안드로이드가 사람 확인을 요구할 때(ask)만 홈에 한 줄.
    · 1.17 이하: 이번 한 번은 사람이 눌러야 한다 — 홈에 한 줄 + 단추. 누르면 알림이 하나 뜨고, 그 알림을 누르면 옛 껍데기가 받아 둔
      새 버전의 '업데이트할까요?' 창이 열린다(native.js nudgeOldUpdate). 안 되면 주소를 복사해 인터넷 앱에서 받게 한다.
  새 버전이 있는지는 배포된 apk/latest.json으로 본다.
*/
export function useShellUpdate() {
  const [version] = useState(() => updateState()?.version || diagnostics()?.version || "");
  const [latest, setLatest] = useState(null);
  const [state, setState] = useState(() => updateState());
  useEffect(() => {
    if (!version) return undefined;
    let on = true;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      setState(updateState());
      fetch("/apk/latest.json", { cache: "no-store" }).then((r) => r.json()).then((j) => on && setLatest(j)).catch(() => {});
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => { on = false; document.removeEventListener("visibilitychange", look); };
  }, [version]);
  const behind = !!latest?.versionName && Number(latest.versionCode) > 0 && latest.versionName !== version;
  return { version, latest, behind, state, old: !!version && !state, refresh: () => setState(updateState()) };
}

/* 누른 뒤 무슨 일이 일어나는지까지 — 홈 한 줄과 설정 칸이 같이 쓴다 */
function UpdateAction({ up, showToast }) {
  const T = useTheme();
  const { latest, old, state, refresh } = up;
  const [help, setHelp] = useState(false);
  const [poked, setPoked] = useState(false);   // 옛 껍데기: 눌러야 할 알림을 띄웠다
  const [working, setWorking] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearInterval(timer.current), []);

  const press = () => {
    if (old) {
      const sent = nudgeOldUpdate();
      setPoked(sent);
      setTimeout(() => setHelp(true), sent ? 8000 : 0);
      return;
    }
    updateNow();
    setWorking(true);
    // 다 되면 앱이 닫혔다 새 버전으로 바뀐다. 안 바뀌면(인터넷·취소) 이유를 보여 준다
    let n = 0;
    clearInterval(timer.current);
    timer.current = setInterval(() => {
      refresh();
      const s = updateState();
      if ((s && !s.busy && n > 2) || n++ > 60) { clearInterval(timer.current); setWorking(false); setHelp(!!s?.err); }
    }, 1000);
  };
  const copy = () => navigator.clipboard?.writeText(latest.url).then(() => showToast("주소를 복사했어요 · 인터넷 앱에 붙여 넣어 여세요")).catch(() => {});

  return (
    <>
      <button onClick={press} disabled={working} style={{ ...primaryBtn(T), width: "auto", minHeight: 40, padding: "0 16px", fontSize: 14.5, opacity: working ? 0.6 : 1 }}>
        {working ? "업데이트하는 중…" : "지금 업데이트"}
      </button>
      {poked && (
        <div style={{ color: T.cream, fontSize: 13.5, fontWeight: 700, lineHeight: 1.5, marginTop: 8 }}>
          지금 화면 위에 뜬 알림('0월 월급으로 118원…')을 눌러 주세요 — '업데이트' 창이 열려요.
          <span style={{ display: "block", color: T.muted, fontSize: 12.5, fontWeight: 400 }}>알림 글은 업데이트 창을 여는 데만 쓰는 거라 무시하세요. 사라졌으면 알림창을 내려서 누르면 돼요.</span>
        </div>
      )}
      {help && (
        <div style={{ color: T.muted, fontSize: 12.5, lineHeight: 1.55, marginTop: 8 }}>
          {old
            ? "창이 안 열리면 아직 새 버전을 받기 전이에요 — 몇 시간 뒤에 다시 하거나, 지금 바로 하려면 아래 주소를 인터넷 앱에서 열어 받은 파일을 그대로 깔면 돼요(기록은 그대로)."
            : `못 했어요${state?.err ? ` — ${state.err}` : ""}. 잠시 뒤 다시 눌러 주세요. 계속 안 되면 아래 주소로 받아서 깔아도 돼요(기록은 그대로).`}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
            <span style={{ flex: 1, minWidth: 0, fontFamily: F.mono, fontSize: 11.5, overflowWrap: "anywhere", userSelect: "all" }}>{latest.url}</span>
            <button onClick={copy} style={{ flexShrink: 0, minHeight: 36, padding: "0 12px", borderRadius: 8, border: `1px solid ${T.border}`, background: "transparent", color: T.cream, fontSize: 13, cursor: "pointer" }}>복사</button>
          </div>
        </div>
      )}
    </>
  );
}

/** 홈 맨 위 한 줄 — 사람이 눌러야 할 때만 */
export function UpdateBanner({ showToast }) {
  const T = useTheme();
  const up = useShellUpdate();
  if (!up.behind || !(up.old || up.state?.ask)) return null;
  return (
    <div style={{ ...card(T), display: "flex", gap: 12, padding: "12px 14px", marginBottom: 12 }}>
      <span aria-hidden="true" style={{ flexShrink: 0, width: 36, height: 36, borderRadius: "50%", background: tone(T, "good").tint, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Download size={18} color={tone(T, "good").text} strokeWidth={2.2} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ color: T.cream, fontSize: 14, fontWeight: 700 }}>앱 새 버전 {up.latest.versionName}이 나왔어요</div>
        <div style={{ color: T.muted, fontSize: 12.5, lineHeight: 1.5, margin: "2px 0 8px" }}>
          {up.old ? "이번 한 번만 눌러 주세요. 다음부터는 묻지 않고 저절로 바뀌어요." : "이 폰은 한 번 눌러 주셔야 깔려요. 기록은 그대로 있어요."}
        </div>
        <UpdateAction up={up} showToast={showToast} />
      </div>
    </div>
  );
}

/** 설정 맨 아래 '앱 버전' */
export function AppVersion({ showToast }) {
  const T = useTheme();
  const up = useShellUpdate();
  const { version, latest, behind, state, old } = up;
  if (!version) return null;
  const checked = state?.checkedAt ? Math.round((Date.now() - state.checkedAt) / 60000) : null;
  return (
    <div style={{ marginTop: 16, padding: "10px 12px", borderRadius: 10, background: T.bg2 || "transparent", border: `1px solid ${T.border}`, fontSize: 14, color: T.muted, lineHeight: 1.6, overflowWrap: "anywhere" }}>
      <div>
        앱 버전 <b style={{ color: T.cream }}>{version}</b>
        {latest?.versionName && (behind
          ? <span style={{ color: tone(T, "warn").text, fontWeight: 700 }}> · 새 버전 {latest.versionName} 있어요</span>
          : <span style={{ color: tone(T, "good").text, fontWeight: 700 }}> · 최신</span>)}
      </div>
      {behind && (
        <div style={{ marginTop: 6 }}>
          <div style={{ marginBottom: 8 }}>
            {old ? "이번 한 번만 눌러 주세요. 다음부터는 묻지 않고 저절로 바뀌어요."
              : state?.ask ? "이 폰은 한 번 눌러 주셔야 깔려요."
                : state?.ready ? "받아 뒀어요 — 앱을 벗어나면 저절로 깔려요. 바로 깔려면 누르세요(앱이 잠깐 닫혀요)."
                  : "곧 저절로 받아서 깔아요. 바로 하려면 누르세요(앱이 잠깐 닫혀요)."}
          </div>
          <UpdateAction up={up} showToast={showToast} />
        </div>
      )}
      {!old && !behind && state?.ask && (
        // 최신일 때의 ask는 '이 앱이 앱을 깔아도 됨' 허용이 꺼졌다는 뜻 — 그대로 두면 다음 버전에서 또 사람이 눌러야 한다(2026-12-24)
        <div style={{ fontSize: 12.5, color: tone(T, "warn").text }}>
          다음 업데이트가 저절로 깔리려면 한 번만 허용해 주세요 — 휴대폰 설정 → 애플리케이션 → 내돈챙겨줘 → '출처를 알 수 없는 앱 설치' 켜기
        </div>
      )}
      {!old && !behind && !state?.ask && (
        <div style={{ fontSize: 12.5 }}>
          새 버전은 앱을 안 열어도 한 시간에 한 번 확인해서 저절로 깔아요{checked != null ? ` · ${checked < 1 ? "방금" : checked < 60 ? `${checked}분 전` : `${Math.round(checked / 60)}시간 전`} 확인` : ""}
        </div>
      )}
    </div>
  );
}
