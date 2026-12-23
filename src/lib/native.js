/*
  안드로이드 껍데기 앱과 이야기하는 자리.

  이 가계부는 원래 브라우저에서 도는 웹앱이고, 앞으로도 그렇다. 다만 브라우저가
  못 하는 두 가지가 있어서 그것만 껍데기 앱(이 저장소의 android/ 폴더)에 맡긴다.

    1. **결제 알림 읽기** — 브라우저에는 알림을 보는 통로가 아예 없다.
       권한 문제가 아니라 기능이 없어서, 무엇을 허용해도 안 된다.
    2. **자동 백업** — 브라우저는 사용자가 누르지 않으면 파일을 저장할 수 없다.

  **껍데기가 없으면 전부 조용히 넘어간다.** 크롬으로 열었을 때 아무것도 안
  깨지고, 그냥 이 기능들이 없는 것처럼 군다. 그래야 앱과 브라우저 양쪽에서
  같은 코드가 돈다.
*/

function bridge() {
  return typeof window !== "undefined" ? window.PassbookNative : undefined;
}

/** 지금 껍데기 앱 안에서 돌고 있나 */
export function inNativeApp() {
  return !!bridge();
}

/* ── 결제 알림 ────────────────────────────────────────────────────────── */

/**
 * 쌓인 결제 알림을 가져온다. **가져오면 앱 쪽 큐는 비워진다** —
 * 두 번 등록되는 것이 안 등록되는 것보다 나쁘기 때문이다.
 * 돌려주는 모양: [{ text, pkg, at }]
 */
export function pullPendingPayments() {
  const b = bridge();
  if (!b?.pullPending) return [];
  try {
    const raw = b.pullPending();
    const arr = JSON.parse(raw || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/**
 * 아직 안 가져온 알림이 몇 건인가. 큐를 비우지 않고 세기만 한다.
 * 껍데기가 없거나 못 세면 null.
 */
export function pendingCount() {
  const b = bridge();
  if (!b?.pendingCount) return null;
  try {
    return Number(b.pendingCount());
  } catch {
    return null;
  }
}

/**
 * 껍데기 진단(1.1부터): 리스너 연결 여부, 배터리 최적화, 마지막으로 본 알림,
 * 금액이 든 알림을 결제로 봤는지 최근 30건. 옛 껍데기거나 없으면 null.
 */
export function diagnostics() {
  const b = bridge();
  if (!b?.diagnostics) return null;
  try {
    return JSON.parse(b.diagnostics() || "null");
  } catch {
    return null;
  }
}

/** 배터리 최적화에서 빼 달라고 묻는 창을 연다(1.1부터) */
export function openBatterySettings() {
  const b = bridge();
  try {
    b?.openBatterySettings?.();
  } catch {
    /* 못 열어도 앱은 돈다 */
  }
}

/**
 * 문자함을 읽어도 되는지 묻는다(1.2부터). 허용하면 껍데기가 앱을 열 때마다 문자함에서
 * 아직 안 본 결제 문자를 찾아 넘긴다 — 알림을 놓쳐도 문자함에는 남아 있으니까.
 */
export function requestSmsAccess() {
  const b = bridge();
  try {
    b?.requestSmsAccess?.();
  } catch {
    /* 못 물어도 앱은 돈다 */
  }
}

/** 알림 접근 권한이 켜져 있나. 껍데기가 없으면 null(해당 없음). */
export function hasNotificationAccess() {
  const b = bridge();
  if (!b?.hasNotificationAccess) return null;
  try {
    return !!b.hasNotificationAccess();
  } catch {
    return null;
  }
}

/** 권한 화면을 연다 — 이 권한은 코드로 못 켜고 사람이 직접 켜야 한다 */
export function openNotificationSettings() {
  const b = bridge();
  try {
    b?.openNotificationAccessSettings?.();
  } catch {
    /* 못 열어도 앱은 계속 돈다 */
  }
}

/* ── 위젯·알림에 쓸 요약 (1.3부터) ──────────────────────────────────────── */

/**
 * 홈 맨 위 숫자를 껍데기에 넘긴다. 껍데기는 이걸로 **홈 화면 위젯**을 그리고,
 * **아침 알림**("오늘은 N원까지")을 띄우고, 월급을 넘어선 순간 **경고**를 띄운다.
 *
 * 숫자는 웹이 낸다(App.jsx ctx). 네이티브가 가계부 형식을 알면 웹이 바뀔 때마다
 * 같이 고쳐야 하고, 그러면 위젯 숫자와 화면 숫자가 갈라진다.
 * 모양: { canSpend, perDay, daysLeft, payLeft, bankLeft, hasPay, bankKnown, month }
 */
export function pushSummary(s) {
  const b = bridge();
  if (!b?.summary) return false;
  try {
    b.summary(JSON.stringify(s));
    lastSummary = s;
    return true;
  } catch {
    return false;
  }
}

/** 위젯·알림 상태(1.3부터): { notify, widgets, lastDaily } · 옛 껍데기면 null */
export function widgetState() {
  const b = bridge();
  if (!b?.widgetState) return null;
  try {
    return JSON.parse(b.widgetState() || "null");
  } catch {
    return null;
  }
}

/* ── 자동 백업 ────────────────────────────────────────────────────────── */

/**
 * 데이터를 파일로 떨어뜨린다. 저장된 파일 이름을 돌려주고, 못 하면 null.
 *
 * 하루에 한 파일이라 자주 불러도 파일이 쌓이지 않는다 — 같은 날이면 덮어쓴다.
 */
export function saveBackup(data) {
  const b = bridge();
  if (!b?.saveBackup) return null;
  try {
    const name = b.saveBackup(JSON.stringify(data));
    return name || null;
  } catch {
    return null;
  }
}

/** 백업 목록 — 최신순 [{ name, size }] */
export function listBackups() {
  const b = bridge();
  if (!b?.listBackups) return [];
  try {
    const arr = JSON.parse(b.listBackups() || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** 백업 파일 하나를 읽어 객체로. 실패하면 null. */
export function readBackup(name) {
  const b = bridge();
  if (!b?.readBackup) return null;
  try {
    const text = b.readBackup(name);
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/* ── 앱(껍데기) 스스로 업데이트 ─────────────────────────────────────────── */

/**
 * 1.18부터: { version, latest, latestCode, code, ready, ask, busy, checkedAt, err }. 옛 껍데기면 null.
 *   ready 받아 둠 · ask 사람이 한 번 눌러야 깔림(false면 앱을 벗어날 때 저절로) · busy 지금 확인·받는 중
 */
export function updateState() {
  const b = bridge();
  if (!b?.updateState) return null;
  try { return JSON.parse(b.updateState() || "null"); } catch { return null; }
}
/** '지금 업데이트' — 보고, 받고, 바로 깐다(까는 순간 앱이 잠깐 닫힌다) */
export function updateNow() {
  const b = bridge();
  if (!b?.updateNow) return false;
  try { b.updateNow(); return true; } catch { return false; }
}
/**
 * **1.17까지의 껍데기에서 '업데이트할까요?' 창을 띄우는 길**(2026-12-24).
 *
 * 옛 껍데기는 새 버전을 받아 놓고도 못 깐다 — 앱을 벗어날 때 설치를 걸고는, 안드로이드가 사람 확인을 요구하면 '지금 안 보인다'며
 * 버린다(껍데기 Updater.kt 설명). 그런데 **앱이 켜진 채로 앱이 한 번 더 불리면** 벗어남과 돌아옴이 한 번에 일어나서 그 창이 뜬다.
 * 우리 앱 알림을 누르는 것이 바로 그것이다. 옛 껍데기가 웹의 부탁으로 띄울 수 있는 알림은 '월급 초과 경고' 하나뿐이라, 그 알림을 한 번
 * 띄우고(숫자 0월·118원은 표시용) 곧바로 진짜 요약으로 되돌린다. 화면이 "위에 뜬 알림을 누르세요"라고 안내한다.
 * 배포된 1.17로 끝까지 확인했다(안드로이드 15). 알림을 꺼 둔 폰이면 못 띄운다 → false.
 */
let lastSummary = null;
export function nudgeOldUpdate() {
  const b = bridge();
  if (!b?.summary || updateState() || !lastSummary || widgetState()?.notify === false) return false;
  try {
    b.summary(JSON.stringify({ ...lastSummary, hasPay: true, canSpend: 1 }));      // 경고 기억을 비운다 — 이미 모자란 폰이면 새 경고가 안 뜬다
    b.summary(JSON.stringify({ ...lastSummary, hasPay: true, canSpend: -118, month: 0 }));
    b.summary(JSON.stringify(lastSummary));
    return true;
  } catch { return false; }
}

/* ── 위젯 대중교통 단추(껍데기 1.16) ── 누른 시각 목록(ms). 옛 껍데기면 빈 목록 */
export function transitTaps() {
  const b = bridge();
  if (!b?.transitTaps) return [];
  try { const arr = JSON.parse(b.transitTaps() || "[]"); return Array.isArray(arr) ? arr : []; } catch { return []; }
}
/** 넣은 누름(이 시각까지)을 껍데기에서 지운다 */
export function ackTransitTaps(uptoMs) {
  const b = bridge();
  try { b?.ackTransitTaps?.(String(uptoMs)); } catch { /* 옛 껍데기 */ }
}
