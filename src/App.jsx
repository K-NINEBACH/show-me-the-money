import { useState, useEffect, useCallback, useRef, lazy, Suspense } from "react";
import { Plus, Settings, Home as HomeIcon, BookOpen, Calendar, Stethoscope } from "lucide-react";
import { STORAGE_KEY, INBOX_KEY, SEEN_KEY, SEEN_DEAL_KEY, ALERT_LOG_KEY } from "./lib/constants";
import { THEMES, DARK, ThemeContext, F, applyThemeVars } from "./lib/theme";
import { defaultData, migrate, autoCategorize, autoProcessFixed, repairMisdatedAuto, findPayDeposit, fixedInfo, monthKey, monthKeyOffset, daysInMonthKey, todayISO, netAmount, nextDayOfMonth, effectiveBill, personalView, potSummary, aheadQuota } from "./lib/data";
import { NavBtn } from "./components/common";
import { pullPendingPayments, saveBackup, inNativeApp, pushSummary, transitTaps, ackTransitTaps } from "./lib/native";
import { applyWidgetTaps, foldTransitExpenses } from "./lib/transit";
import { autoRecordPayments, isCancelText, dealKey, ledgerBalance, syncMoment } from "./lib/auto-record";
import { fetchDrops, markApplied } from "./lib/drop";
import { parseStatement, reconcileStatement, reprojectInstallment } from "./lib/statement";

/*
  받은 알림을 어떻게 처리했는지 남긴다(진단용, 최근 40건). 결제가 안 들어왔을 때
  웹이 받아 놓고 넘긴 건지, 애초에 못 받은 건지 설정 화면에서 가를 수 있게.
*/
function logAlerts(rows) {
  if (!rows.length) return;
  try {
    const old = JSON.parse(localStorage.getItem(ALERT_LOG_KEY) || "[]");
    // 알림 하나에 두 줄(받음·처리 결과)이 쌓인다 — 껍데기 기록(30건)보다 넉넉히 둬야 설정에서 안 끊긴다
    localStorage.setItem(ALERT_LOG_KEY, JSON.stringify([...old, ...rows.map((r) => ({ ...r, loggedAt: Date.now() }))].slice(-150)));
  } catch { /* 못 적어도 앱은 돈다 */ }
}
import { ErrorBoundary } from "./components/ErrorBoundary";
import { HomeView } from "./screens/Home";
import { AddView } from "./screens/Add";
import { LedgerView } from "./screens/Ledger";
// 홈/기록/내역은 매일 쓰는 탭이라 그대로 즉시 로드하고, 온보딩·월마감·달력·설정은
// 자주 안 들어가는 화면이라 lazy로 분리 — 평소에 쓰는 3탭의 초기 로딩 크기를 줄여서
// 앱을 켤 때 실제로 체감되는 속도를 개선함. 한 번 들어가면 서비스워커가 캐시해두니
// 그다음부턴 이 지연도 없음.
const Onboarding = lazy(() => import("./screens/Gates").then((m) => ({ default: m.Onboarding })));
const MonthWrapUp = lazy(() => import("./screens/Gates").then((m) => ({ default: m.MonthWrapUp })));
const CalendarView = lazy(() => import("./screens/Calendar").then((m) => ({ default: m.CalendarView })));
const ConsultView = lazy(() => import("./screens/Consult").then((m) => ({ default: m.ConsultView })));
const SettingsView = lazy(() => import("./screens/Settings").then((m) => ({ default: m.SettingsView })));

/*
  **위젯·아침 알림에 쓸 요약을 껍데기에 넘긴다**(2026-09-17, 껍데기 1.3부터).

  사용자의 핵심은 "굳이 추가적인 제스처나 행동 없이 한눈에". 마지막까지 남아 있던 행동이
  '앱을 여는 것'이었다. 숫자가 바뀔 때마다 넘겨 두면 껍데기가 홈 화면 위젯을 그리고,
  아침에 "오늘은 N원까지"를 알리고, 월급을 넘어선 순간 경고를 띄운다.
  **숫자는 웹이 낸다** — 네이티브가 가계부 형식을 알면 계산이 두 벌이 되고 반드시 갈라진다.

  화면이 없는 컴포넌트인 이유: 이 값들은 로딩·온보딩 게이트 **뒤**에서 만들어지는데,
  그 자리에 useEffect를 쓰면 렌더마다 훅 수가 달라져 앱이 통째로 죽는다(React #310).
*/
function NativeSummary({ s }) {
  const key = JSON.stringify(s);
  useEffect(() => { pushSummary(JSON.parse(key)); }, [key]);
  return null;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppInner />
    </ErrorBoundary>
  );
}

function LoadingGate({ T }) {
  return (
    <div style={{ background: T.bg, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ color: T.cream, fontFamily: F.body }}>불러오는 중…</div>
    </div>
  );
}

function AppInner() {
  const [data, setData] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState("home");
  /*
    밖에서 넘어온 결제 문자.

    안드로이드에서 문자·알림을 '공유 → 내돈챙겨줘'로 보내면 manifest의
    share_target을 타고 ?text=... 로 열린다. MacroDroid 같은 자동화 앱이
    같은 주소를 직접 열어도 똑같이 동작한다(?paste=... 도 받는다).

    **주소는 곧바로 지운다.** 안 지우면 새로고침할 때마다 같은 문자가 다시
    올라오고, 홈 화면에 그 주소가 저장돼 버리면 앱을 켤 때마다 뜬다.
  */
  const [pendingText, setPendingText] = useState(null);
  useEffect(() => {
    let raw = null;
    try {
      const q = new URLSearchParams(window.location.search);
      raw = q.get("text") || q.get("paste") || q.get("title");
    } catch {
      /* 주소가 이상해도 앱은 떠야 한다 */
    }
    if (!raw || !raw.trim()) return;
    setPendingText(raw);
    setTab("add");
    try {
      window.history.replaceState({}, "", window.location.pathname);
    } catch {
      /* 주소를 못 지워도 등록은 되게 둔다 */
    }
  }, []);

  /*
    껍데기 앱이 모아 둔 결제 알림을 가져온다.

    앱을 켤 때와 화면으로 돌아올 때, 그리고 **켜 둔 동안에도 이따금** 확인한다.
    알림은 앱이 꺼져 있을 때도 오므로 저쪽에 쌓여 있고, 여기서 가져오면 저쪽
    큐는 비워진다.

    켜 둔 동안에도 보는 이유: 예전엔 껍데기가 보내는 '돌아옴' 신호에만 기댔다.
    그래서 앱을 보고 있는 중에 결제 알림이 오면 큐에 쌓이기만 하고, 앱을
    나갔다 다시 들어와야 그제야 들어왔다. 결제하고 바로 앱을 여는 게 흔한
    흐름이라 이 자리에서 자주 놓쳤다.

    여기서는 받아만 둔다. 이 중에 무엇을 자동으로 넣을지는 바로 아래 효과가
    auto-record.js의 규칙으로 정하고, 확실하지 않은 것은 알림함에 남는다.
  */
  /*
    **알림함은 휴대폰에 저장한다.**

    껍데기는 여기서 가져가는 순간 자기 큐를 비운다. 그런데 알림함이 메모리에만
    있어서, 애매해서 보류된 알림은 앱을 닫는 순간 양쪽 어디에도 남지 않았다.
    "애매하면 알림함에 남겨 사람이 나중에 넣는다"가 사실은 "앱을 켜 둔 동안만"
    이었던 것이다. 보지도 못한 알림은 나중에 넣을 수도 없다.

    가계부 데이터와 다른 칸(INBOX_KEY)에 둔다. 한 번 판단한 표시(checked)도 같이
    저장되므로, 다시 켜도 보류한 것을 자동으로 재판단하지 않는다.
  */
  const [inbox, setInbox] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(INBOX_KEY) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const saveInbox = (list) => { try { localStorage.setItem(INBOX_KEY, JSON.stringify(list)); } catch { /* 저장 못 해도 앱은 돈다 */ } };
  useEffect(() => { saveInbox(inbox); }, [inbox]);
  // 알림을 가져오는 타이머는 한 번만 걸려서 inbox를 직접 못 본다 — 최신 값을 여기로
  const inboxRef = useRef(inbox);
  inboxRef.current = inbox;
  useEffect(() => {
    const pull = () => {
      const pulled = pullPendingPayments();
      if (!pulled.length) return;
      /*
        이미 받아 처리한 알림은 다시 안 받는다. 껍데기는 휴대폰을 재시작하거나 앱을
        업데이트하면 알림창에 남은 알림을 다시 넘긴다. 그걸 또 처리하면, 예컨대 이미
        기록을 되돌린 취소 알림이 짝을 못 찾아 알림함에 괜히 뜬다.
      */
      let seen = [];
      try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); } catch { seen = []; }
      const fresh = pulled.filter((g) => !seen.includes(g.text));
      logAlerts(pulled.filter((g) => seen.includes(g.text)).map((g) => ({ text: g.text, at: g.at, outcome: "이미 받은 알림이라 무시" })));
      try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, ...fresh.map((g) => g.text)].slice(-500))); } catch { /* 못 적어도 앱은 돈다 */ }
      // 글자는 달라도 같은 거래(문자 앱 알림과 문자함에서 같은 문자)면 한 번만 — dealKey 설명 참고
      let deals = [];
      try { deals = JSON.parse(localStorage.getItem(SEEN_DEAL_KEY) || "[]"); } catch { deals = []; }
      const got = [];
      const twice = [];
      /*
        먼저 온 쪽이 알림함에 보류돼 있으면 버리지 않고 **나중 것으로 바꿔 다시 판단한다.**
        문자는 보낸 앱으로 은행을 못 가려 보류될 수 있는데, 같은 거래가 은행 앱 알림으로
        오면 그쪽은 가려진다. 나중 것을 버리면 가려질 수 있는 거래가 알림함에 남는다.
      */
      const replaced = new Set();
      for (const g of fresh) {
        const k = dealKey(g.text);
        if (k && deals.includes(k)) {
          const held = inboxRef.current.find((i) => i.checked && !replaced.has(i.text) && dealKey(i.text) === k);
          if (!held) { twice.push(g); continue; }
          replaced.add(held.text);
        } else if (k) deals.push(k);
        got.push(g);
      }
      try { localStorage.setItem(SEEN_DEAL_KEY, JSON.stringify(deals.slice(-300))); } catch { /* 못 적어도 앱은 돈다 */ }
      logAlerts(twice.map((g) => ({ text: g.text, at: g.at, outcome: "같은 거래가 문자·알림으로 또 와서 무시" })));
      logAlerts(got.map((g) => ({ text: g.text, at: g.at, outcome: "받음" })));
      if (!got.length) return;
      /*
        같은 문구는 한 번만. 껍데기가 다시 연결될 때 알림창에 남은 것을 한 번 더
        훑어 넘기는데, 이미 알림함에 있는 걸 또 쌓으면 같은 줄이 늘어난다.
        광고 같은 게 섞여 끝없이 쌓이지 않게 최근 50건만 둔다.

        **받자마자 저장부터 한다**(2026-12-23). 껍데기 큐는 가져오는 순간 비워지고 SEEN_KEY에도 '받음'으로 적혔는데, 알림함은 화면이 다시
        그려진 뒤에야 저장됐다. 앱으로 돌아온 순간엔 새 웹 버전이 화면을 새로 고치기도 해서(main.jsx), 그 사이면 결제 알림이 양쪽
        어디에도 안 남고 다시 오지도 않았다.
      */
      const merge = (prev) => {
        const kept = replaced.size ? prev.filter((p) => !replaced.has(p.text)) : prev;
        return [...kept, ...got.filter((g) => !kept.some((p) => p.text === g.text))].slice(-50);
      };
      saveInbox(merge(inboxRef.current));
      setInbox(merge);
    };
    pull();
    window.addEventListener("passbook-native-resume", pull);
    // 껍데기가 아니면 가져올 것 자체가 없으므로 타이머도 안 건다
    const tick = inNativeApp()
      ? setInterval(() => { if (document.visibilityState === "visible") pull(); }, 15000)
      : null;
    return () => {
      if (tick) clearInterval(tick);
      window.removeEventListener("passbook-native-resume", pull);
    };
  }, []);

  /*
    자동 등록 — 확실한 것만.

    조건에 안 맞는 것은 알림함에 남아 사람이 본다. 넣은 것에는 auto 표시가
    붙어서 내역에서 '자동' 배지로 보인다 — 이상하면 그 줄만 훑어 지울 수 있다.

    **한 번 보류한 알림은 다시 자동으로 넣지 않는다**(checked 표시). 이 효과는
    data가 바뀔 때마다 도는데, 예전엔 그때마다 알림함 전체를 다시 판단했다.
    그러면 "애매하니 사람이 보라"고 미뤄 둔 것이 나중에 엉뚱한 데이터 변경에
    편승해 조용히 들어간다 — 백업을 되돌렸더니 알림함에 있던 건이 딸려 들어오는
    식이다. 보류했다는 건 사람이 보고 정하라는 뜻이므로, 그다음은 '채우기'를
    눌러서만 들어간다.
  */
  useEffect(() => {
    if (!data?.autoRecord) return;
    const fresh = inbox.filter((i) => !i.checked);
    const heldBefore = inbox.filter((i) => i.checked);
    // 보류된 것도 넘긴다 — 자동으로 넣지는 않고, 결제·취소 짝을 맞출 때만 쓴다
    const { next, registered, leftover, dropped, undone, skipped, synced, settled, transits, ignored, dupPaid, alreadyBilled, otherAcct } = autoRecordPayments(dataRef.current || data, fresh, heldBefore);   // 다시 그려지기 전에 다른 길이 먼저 저장했을 수 있다 — 가장 최근 저장본 위에서(2026-12-08)
    // 새로 온 것도, 치울 짝도 없으면 아무 상태도 안 바꾼다 — 안 그러면 이 효과가 끝없이 돈다
    if (fresh.length === 0 && dropped.length === 0) return;
    const keep = new Set(leftover);
    const gone = new Set(dropped);
    const skip = new Set(skipped);
    const won = (n) => `${n > 0 ? "+" : "-"}${Math.abs(n).toLocaleString("ko-KR")}원`;
    const syncOf = new Map(synced.map((s) => [s.item, s]));
    const paidOf = new Map(settled.map((s) => [s.item, s]));
    const transitOf = new Map(transits.map((s) => [s.item, s]));
    const quiet = new Set(ignored);
    const dupSet = new Set(dupPaid || []);
    const inBill = new Set(alreadyBilled || []);
    const other = new Set(otherAcct || []);
    logAlerts(fresh.map((i) => ({
      text: i.text, at: i.at,
      outcome: (keep.has(i) ? "알림함에 남김(어느 카드·통장인지 모름 등)"
        : gone.has(i) ? "결제·취소 짝이라 안 넣음"
        : skip.has(i) ? "이미 적힌 거래라 넘김"
        : other.has(i) ? "등록 안 한 다른 통장(계좌 끝자리가 다름)이라 넘김"
        : dupSet.has(i) ? "이미 반영한 카드값 결제라 넘김"
        : quiet.has(i) ? "돈이 움직인 게 아닌 안내(명세서·결제 예정·혜택)라 넘김"
        : paidOf.has(i) ? `카드값 ${paidOf.get(i).instOnly ? "지난달 할부 몫" : paidOf.get(i).partial ? "일부" : "전액"} 결제 확인 → ${paidOf.get(i).card} ${Number(paidOf.get(i).before).toLocaleString("ko-KR")}원 → ${Number(paidOf.get(i).after).toLocaleString("ko-KR")}원${paidOf.get(i).fixedNote ? ` · ${paidOf.get(i).fixedNote.name} ${paidOf.get(i).fixedNote.after.toLocaleString("ko-KR")}원으로(남은 회차 다시 계산)` : ""}${Math.abs(paidOf.get(i).gap || 0) >= 1000 ? ` · 앱이 알던 것보다 ${won(paidOf.get(i).gap)}` : ""}`
        : transitOf.has(i) ? `${transitOf.get(i).month}월 대중교통 합계 반영${transitOf.get(i).paid ? " · 이미 낸 카드값이라 카드값은 그대로" : ""}`
        : isCancelText(i.text) ? "취소 → 기록 되돌림"
        : inBill.has(i) ? "자동 기록함 · 이미 맞춘 카드값에 들어 있어 카드값은 그대로"
        : "자동 기록함")
        + (syncOf.has(i) ? ` · 잔액을 은행과 맞춤(${won(syncOf.get(i).diff)})` : ""),
    })));
    // 판단이 끝난 것만 남기고 표시해 둔다 — 넣은 것과 짝이 맞아 치운 것은 목록에서 빠진다.
    // 그 사이 새로 온 알림(이번에 판단하지 않은 것)은 그대로 둔다 — 예전엔 이 줄이 통째로 덮어써서 지울 수 있었다(2026-12-23)
    const judged = new Set(fresh);
    setInbox((prev) => prev.filter((i) => !gone.has(i) && (!judged.has(i) || keep.has(i))).map((i) => (judged.has(i) ? { ...i, checked: true } : i)));
    const msgs = [];
    // 통장 입출금을 '결제'라고 부르면 안 된다 — 여유에 들어가는 것과 잔액만 바뀌는 것은 다르다
    const moves = registered.filter((x) => x.type === "in" || x.type === "out").length;
    const pays = registered.length - moves;
    if (pays) msgs.push(`결제 ${pays}건 자동으로 기록했어요`);
    if (moves) msgs.push(`통장 입출금 ${moves}건 자동으로 기록했어요`);
    if (undone.length) msgs.push(`취소된 결제 ${undone.length}건을 기록에서 뺐어요`);
    if (dropped.length) msgs.push(`결제 후 취소된 ${Math.round(dropped.length / 2)}건은 넣지 않았어요`);
    if (skipped.length) msgs.push(`이미 적힌 거래 ${skipped.length}건은 넘겼어요`);
    if (otherAcct?.length) msgs.push(`등록 안 한 다른 통장 알림 ${otherAcct.length}건은 넘겼어요`);
    for (const s of settled.filter((x, i, a) => a.findIndex((y) => y.card === x.card) === i)) {
      const last = settled.filter((y) => y.card === s.card).slice(-1)[0];
      msgs.push(`${s.card} 카드값 ${last.instOnly ? "지난달 할부 몫 " : last.partial ? "일부 " : ""}결제를 확인했어요 · 남은 카드값 ${last.after.toLocaleString("ko-KR")}원${last.fixedNote ? ` · ${last.fixedNote.name} ${last.fixedNote.after.toLocaleString("ko-KR")}원` : ""}${last.gap >= 1000 ? ` · 앱이 몰랐던 지난달 결제 ${last.gap.toLocaleString("ko-KR")}원이 있었어요(알림 없던 결제 — 더 써도 되는 돈이 그만큼 줄어요)` : last.gap <= -1000 ? ` · 앱이 알던 것보다 ${(-last.gap).toLocaleString("ko-KR")}원 덜 나갔어요(그만큼 늘어요)` : ""}`);
    }
    for (const t of transits) {
      msgs.push(t.paid
        ? `${t.month}월 대중교통 ${t.total.toLocaleString("ko-KR")}원을 기록했어요(이미 낸 카드값이라 카드값은 그대로)`
        : `${t.month}월 대중교통 ${t.total.toLocaleString("ko-KR")}원을 ${t.card}에 반영했어요`);
    }
    // 같은 통장을 여러 번 맞췄으면 합쳐서 한 번만 알린다
    const byAcc = new Map();
    for (const s of synced) byAcc.set(s.accountId, { name: s.name, diff: (byAcc.get(s.accountId)?.diff || 0) + s.diff });
    for (const s of byAcc.values()) if (s.diff) msgs.push(`${s.name} 잔액을 은행과 맞췄어요(${won(s.diff)})`);
    if (next !== data) persist(next);
    if (msgs.length) showToast(msgs.join(" · "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inbox, data]);
  const [toast, setToast] = useState("");
  const [loadError, setLoadError] = useState(null);
  const [, forceTick] = useState(0);

  // PWA로 설치해서 쓰면 화면을 껐다 켜거나 다른 앱 갔다 와도 이 탭이 메모리에 그대로
  // 남아있는 경우가 많음 — 그러면 today/curKey 같은 값들이 마지막으로 렌더링됐던
  // 시점에 멈춰있어서, 자정을 넘겨서 돌아오면 "오늘 지출"이나 며칠차 표시가 어제
  // 기준으로 그대로 보이고, 달까지 바뀌었으면 월마감 화면도 안 뜸. 다시 화면을 볼 때
  // 강제로 한 번 더 렌더링해서 날짜 관련 값들이 항상 최신으로 다시 계산되게 함.
  //
  // **자동이체일 처리도 여기서 한 번 더 한다**(2026-12-23). 예전엔 앱을 새로 켤 때만 했는데, 이 앱은 며칠씩 메모리에 떠 있다가 돌아오기만
  // 해서 자동이체일이 지나도 '출금처리 안 함'으로 남았다.
  useEffect(() => {
    const onWake = () => {
      if (document.visibilityState !== "visible") return;
      forceTick((n) => n + 1);
      const d = dataRef.current;
      if (!d?.onboarded) return;
      const next = autoProcessFixed(d);
      if (next !== d) persist(next);
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
    };
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = localStorage.getItem(STORAGE_KEY);
        if (res) {
          const loaded = migrate(JSON.parse(res));
          // 날짜를 잘못 읽어 엉뚱한 달에 들어간 자동 기록을 원래 알림 문구로 바로잡는다(data.js 설명 참고)
          let seenTexts = [];
          try { seenTexts = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); } catch { seenTexts = []; }
          const repaired = repairMisdatedAuto(loaded, seenTexts);
          const processed = autoProcessFixed(repaired.data);
          setData(processed);
          if (processed !== loaded) {
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(processed)); } catch {}
          }
          if (repaired.count) setTimeout(() => showToast(`날짜가 잘못 들어간 자동 기록 ${repaired.count}건을 바로잡았어요`), 600);
        } else setData(defaultData());
      } catch (e) {
        /*
          **읽다가 문제가 생기면 멈춘다**(2026-12-23). 예전엔 빈 가계부로 시작했다 — 그 상태로 무엇이든 저장되면 휴대폰에 있던 진짜 기록
          위에 덮어써지고, 벗어날 때 그날 백업까지 빈 것으로 바뀐다. 이제 기록은 그대로 두고 ErrorBoundary가 되돌리는 길을 보여 준다.
        */
        setLoadError(e || new Error("기록을 읽지 못함"));
      } finally { setLoaded(true); }
    })();
  }, []);

  const persist = useCallback(async (next) => {
    next = autoCategorize(next);   // 정기결제·같은 가맹점은 카테고리를 알아서(2026-11-09, data.js)
    // 손으로 적은 대중교통 카드 결제는 그 달 대중교통 한 줄로(2026-12-03, lib/transit.js)
    const folded = foldTransitExpenses(next, monthKey(new Date()));
    if (folded !== next) { next = folded; setTimeout(() => showToast("대중교통은 말일 대중교통 한 줄에 합쳤어요(달력 그 날에 보여요)"), 1600); }
    /*
      **저장하는 즉시 dataRef도 바꾼다**(2026-12-08 — 카드 결제 한 건이 최근 결제 알림엔 '자동 기록함'인데 내역에 없었다). 앱으로 돌아오는 순간
      알림 넣기와 위젯 대중교통 넣기가 같이 돈다. dataRef는 다시 그려질 때만 바뀌어서, 뒤의 것이 알림을 넣기 전 데이터에 누름을 더해
      저장하며 방금 넣은 결제를 덮어 지웠다(카드값도 같이 되돌아감).
    */
    dataRef.current = next;
    setData(next);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); }
    catch { showToast("저장에 실패했어요"); }
  }, []);

  /*
    새 알림 문구가 뜨면 앞 문구의 타이머를 끊는다. 예전엔 앞 타이머가 그대로 살아
    있어서 연달아 뜬 뒤 문구를 일찍 지웠다 — 결제가 자동으로 들어가고 곧바로 취소가
    오면 "기록에서 뺐어요"가 뜨자마자 사라졌다.
  */
  /*
    **Claude가 넣어 둔 것 받기**(lib/drop.js 설명). 켤 때·돌아올 때 암호화된 받은편지함을 받아 풀고,
    카드 명세서면 명세서로 맞추기(lib/statement.js)를 그대로 돌린다. 사람이 붙여 넣던 걸 대신한다.
    카드는 보낸 쪽이 적은 이름 조각('롯데')이 든 카드가 딱 하나일 때만 — 못 찾으면 적용하지 않고
    남겨 둔다(카드를 등록하면 다음에 적용된다).
  */
  const dataRef = useRef(data);
  dataRef.current = data;
  useEffect(() => {
    if (!loaded) return;
    let busy = false;
    const run = async () => {
      if (busy || !dataRef.current) return;
      busy = true;
      try {
        const msgs = await fetchDrops();
        if (!msgs.length) return;
        let d = dataRef.current;
        const done = [];
        const logs = [];
        const notes = [];
        for (const m of msgs) {
          /*
            **모르는 종류는 '적용함'으로 적지 않는다**(2026-09-25). 새 종류(예: inbox)를 보내면, 폰이 아직
            옛 판을 띄운 채로 먼저 받아서 모르는 메시지로 보고 적용함으로 적어 버렸다 — 새 판이 와도 '이미
            넣음'으로 건너뛰어 영영 안 들어갔다(9/16 롯데와 같은 병). 남겨 두면 새 판이 받아서 넣는다.
          */
          if (!["statement", "cardbill", "fixdate", "inbox", "alert", "account", "income", "fixedit", "fixpay"].includes(m.kind)) {
            logs.push({ at: Date.now(), id: m.id, text: `이 판이 모르는 메시지(${m.kind}) — 새 판에서 넣을게요` });
            continue;
          }
          /*
            **앱까지 못 온 알림을 Claude가 흘려 넣기**(2026-09-25). 폰 껍데기가 걸러서(예: 한 자리 금액
            '입금 1원') 앱에 아예 안 온 알림은 알림함에도 없다. 사용자가 보여 준 알림 문구를 받은 것처럼
            지금 규칙에 그대로 태운다 — 사람이 손으로 적는 게 아니라 은행 알림이 온 것과 똑같이 처리된다
            (잔액 맞춤까지). 같은 거래 표시(dealKey)도 남겨서, 나중에 껍데기가 같은 알림을 다시 보내도 두 번 안 들어간다.
          */
          if (m.kind === "alert") {
            const item = { text: String(m.text || ""), pkg: m.pkg || "", at: Number(m.alertAt) || Date.now() };
            const r = autoRecordPayments(d, [item], []);
            d = r.next;
            try {
              const k = dealKey(item.text);
              if (k) {
                const deals = JSON.parse(localStorage.getItem(SEEN_DEAL_KEY) || "[]");
                if (!deals.includes(k)) localStorage.setItem(SEEN_DEAL_KEY, JSON.stringify([...deals, k].slice(-300)));
              }
            } catch { /* 못 적어도 아래 '이미 적힌 거래' 검사가 두 번째를 막는다 */ }
            const what = r.registered.length ? `${r.registered.length}건 넣음` : r.leftover.length ? "여전히 못 넣음(알림함으로)" : "이미 있는 거래라 넘김";
            if (r.leftover.length) setInbox((prev) => [...prev, ...r.leftover.map((x) => ({ ...x, checked: true }))]);
            logs.push({ at: Date.now(), id: m.id, text: `못 받았던 알림 '${item.text.slice(0, 24)}…' — ${what}${r.synced?.length ? " · 잔액도 은행과 맞춤" : ""}` });
            if (r.registered.length) notes.push(`못 받았던 알림 ${r.registered.length}건을 넣었어요`);
            done.push(m.id);
            continue;
          }
          /*
            **알림함에 보류된 알림을 다시 판단해 넣기**(2026-09-24, 사용자: "알림함에 남은 그 1원도 너가 넣어놔").
            한 번 보류한 건 다시 자동으로 판단하지 않는 게 원칙이라(엉뚱한 변경에 편승하지 않게), 규칙을
            고친 뒤에도 이미 보류된 건 그대로 남는다. Claude가 문구 조각으로 **그것만 골라** 지금 규칙으로
            다시 돌린다. 넣은 건 알림함에서 빠지고, 여전히 못 넣는 건 그대로 남는다.
          */
          if (m.kind === "inbox") {
            const picked = (inboxRef.current || []).filter((i) => String(i.text || "").includes(m.match));
            if (!picked.length) {
              // 닫지 않고 남겨 둔다 — 알림함을 다 못 읽은 순간일 수 있다. 다음에 열 때 다시 찾는다(안내는 한 줄만 남는다)
              logs.push({ at: Date.now(), id: m.id, text: `알림함에서 '${m.match}'를 아직 못 찾았어요 — 다음에 다시 찾을게요` });
              continue;
            }
            const r = autoRecordPayments(d, picked.map(({ checked, ...rest }) => rest), []);
            d = r.next;
            const stillHeld = new Set(r.leftover);
            const handled = picked.filter((p) => !r.leftover.some((l) => l.text === p.text && l.at === p.at));
            setInbox((prev) => prev.filter((i) => !handled.some((h) => h.text === i.text && h.at === i.at)));
            logs.push({ at: Date.now(), id: m.id, text: `알림함의 '${m.match}' ${picked.length}건 다시 판단 — ${r.registered.length}건 넣음${stillHeld.size ? `, ${stillHeld.size}건은 여전히 못 넣음` : ""}` });
            if (r.registered.length) notes.push(`알림함에 있던 ${r.registered.length}건을 넣었어요`);
            done.push(m.id);
            continue;
          }
          /*
            **매달 들어오는 돈 적기 · 고정지출 금액 고치기**(`kind: "income"` · `"fixedit"`, 2026-10-03, 사용자: 청년도약계좌는
            70만 원이 빠지는데 엄마가 20만 원을 넣어 준다). 앱에서 손으로 해도 되지만 "너가 해"라서 Claude가 넣는다.
            income — 이름이 같은 게 있으면 금액만 바꾸고, 없으면 새로 적는다. fixedit — 이름 조각이 든 고정지출이 **딱 하나**일 때만 월 금액을 바꾼다.
          */
          /*
            **이미 들어온 출금을 고정지출에 짝지어 주기**(`kind: "fixpay"`, 2026-10-06). 같은 금액 항목이 여럿이라 자동으로 못 골라 그냥
            출금으로만 적힌 것을, 사람이 '출금처리'를 눌렀을 때와 똑같이 잇는다(받는 곳도 항목에 적어 다음 달부터는 자동).
            이름 조각이 든 고정지출이 하나이고, 그 달 안에 아직 안 이어진 같은 금액의 출금이 **하나**일 때만 한다.
          */
          if (m.kind === "fixpay") {
            const key = /^\d{4}-\d{2}$/.test(String(m.month || "")) ? m.month : monthKey(new Date());
            const fh = (d.fixedExpenses || []).filter((f) => String(f.name).includes(String(m.name || "")) && !(f.paidMonths && f.paidMonths[key]));
            if (fh.length !== 1) { logs.push({ at: Date.now(), id: m.id, text: `고정지출 '${m.name}' — 처리 안 된 것 중 하나로 못 찾았어요(${fh.length}건)` }); continue; }
            const f = fh[0];
            const amt = Number(fixedInfo(f, key).amount);
            const ents = (d.balanceEntries || []).filter((b) => b.type === "out" && !b.isAdjustment && !b.linkedFixedId && !b.transferId
              && String(b.date).slice(0, 7) === key && Number(b.amount) === amt);
            if (ents.length !== 1) { logs.push({ at: Date.now(), id: m.id, text: `${f.name} ${amt.toLocaleString("ko-KR")}원 — 이어 줄 출금 기록을 하나로 못 찾았어요(${ents.length}건)` }); continue; }
            const e = ents[0];
            const payee = e.memo && String(e.memo).length >= 2 ? e.memo : null;
            d = { ...d,
              balanceEntries: d.balanceEntries.map((b) => (b.id === e.id ? { ...b, linkedFixedId: f.id, linkedFixedMonth: key, memoBefore: b.memo, memo: `${f.name} 자동이체` } : b)),
              fixedExpenses: d.fixedExpenses.map((x) => (x.id === f.id ? { ...x, paidMonths: { ...(x.paidMonths || {}), [key]: e.id }, ...(payee ? { payeeHint: payee } : {}) } : x)) };
            logs.push({ at: Date.now(), id: m.id, text: `${f.name} ${amt.toLocaleString("ko-KR")}원 — ${e.date} 출금('${e.memo}')에 이어 처리 완료로 표시했어요` });
            notes.push(`${f.name}을 출금처리로 이었어요`);
            done.push(m.id);
            continue;
          }
          if (m.kind === "income") {
            const nm = String(m.name || "").trim(); const amount = Number(m.amount);
            if (!nm || !(amount > 0)) { logs.push({ at: Date.now(), id: m.id, text: "매달 들어오는 돈 — 이름이나 금액을 못 읽어 안 넣었어요" }); done.push(m.id); continue; }
            const list = d.fixedIncomes || [];
            const same = list.find((i) => i.name === nm);
            d = { ...d, fixedIncomes: same ? list.map((i) => (i === same ? { ...i, amount } : i)) : [...list, { id: "i" + Date.now(), name: nm, amount, receivedMonths: {} }] };
            logs.push({ at: Date.now(), id: m.id, text: `매달 들어오는 돈 '${nm}' +${amount.toLocaleString("ko-KR")}원을 ${same ? "고쳤어요" : "적었어요"}` });
            notes.push(`매달 들어오는 돈 ${nm}을 적었어요`);
            done.push(m.id);
            continue;
          }
          if (m.kind === "fixedit") {
            const amount = Number(m.amount);
            const fh = (d.fixedExpenses || []).filter((f) => String(f.name).includes(String(m.card || "")));
            if (fh.length !== 1 || !(amount > 0)) {
              logs.push({ at: Date.now(), id: m.id, text: `고정지출 '${m.card}' — 하나로 못 찾아(${fh.length}건) 금액을 안 고쳤어요` });
              continue;
            }
            const f = fh[0];
            d = { ...d, fixedExpenses: d.fixedExpenses.map((x) => (x.id === f.id ? { ...x, baseAmount: amount } : x)) };
            logs.push({ at: Date.now(), id: m.id, text: `${f.name} 월 금액을 ${Number(f.baseAmount).toLocaleString("ko-KR")}원 → ${amount.toLocaleString("ko-KR")}원으로 고쳤어요` });
            notes.push(`${f.name} 금액을 고쳤어요`);
            done.push(m.id);
            continue;
          }
          /*
            **통장에 계좌 끝자리 적기**(`kind: "account"`, 2026-09-30). 같은 은행 통장이 둘이면 끝자리로 가른다
            (auto-record의 acctTailOf). 다른 통장 알림이 이미 잘못 붙었으면 그 기록(drop: 종류·금액·시각)을 빼고,
            balance가 있으면 은행이 알려 준 잔액으로 맞춘다.
          */
          if (m.kind === "account") {
            const accHits = (d.accounts || []).filter((a) => String(a.name).includes(m.card));
            if (accHits.length !== 1) {
              logs.push({ at: Date.now(), id: m.id, text: `${m.card} — 그 통장을 하나로 못 찾아 아직 안 넣었어요` });
              continue;
            }
            const acc = accHits[0];
            const firstId = d.accounts[0]?.id;
            let entries = d.balanceEntries || [];
            let removedNote = "";
            if (m.drop) {
              const bad = entries.filter((b) => b.auto && !b.isAdjustment && (b.accountId || firstId) === acc.id
                && b.type === m.drop.type && Number(b.amount) === Number(m.drop.amount) && b.autoTime === m.drop.time
                && (!m.drop.date || b.date === m.drop.date));
              if (bad.length === 1) {
                entries = entries.filter((b) => b.id !== bad[0].id);
                removedNote = ` · 잘못 붙은 ${m.drop.type === "in" ? "입금" : "출금"} ${Number(m.drop.amount).toLocaleString("ko-KR")}원을 뺐어요`;
              } else removedNote = ` · 뺄 기록을 하나로 못 찾음(${bad.length}건)`;
            }
            let accounts = d.accounts.map((a) => (a.id === acc.id ? { ...a, acctTail: String(m.tail) } : a));
            let balNote = "";
            if (m.balance != null && Number.isFinite(Number(m.balance))) {
              const diff = Number(m.balance) - ledgerBalance(accounts, entries, acc.id);
              const today = syncMoment().slice(0, 10);
              if (diff) entries = [...entries, { id: "b" + Date.now(), type: diff > 0 ? "in" : "out", amount: Math.abs(diff), date: today,
                memo: "은행 잔액에 맞춤", accountId: acc.id, isAdjustment: true, auto: true }];
              accounts = accounts.map((a) => (a.id === acc.id ? { ...a, bankSync: { at: syncMoment(), balance: Number(m.balance) } } : a));
              balNote = ` · 잔액 ${Number(m.balance).toLocaleString("ko-KR")}원으로 맞춤`;
            }
            d = { ...d, accounts, balanceEntries: entries };
            logs.push({ at: Date.now(), id: m.id, text: `${acc.name}에 계좌 끝자리 ${m.tail}을 적었어요${removedNote}${balNote}` });
            notes.push(`${acc.name} 통장을 계좌 끝자리로 구분해요`);
            done.push(m.id);
            continue;
          }
          const hits = (d.cards || []).filter((c) => String(c.name).includes(m.card));
          if (hits.length !== 1) {
            logs.push({ at: Date.now(), id: m.id, text: `${m.card} — 앱에서 그 카드를 못 찾아 아직 안 넣었어요` });
            continue;
          }
          const card = hits[0];
          /*
            **카드값을 카드 앱 숫자로 그대로 맞추기**(2026-09-17). 명세서 줄을 다 옮기지 않아도 되는 자리다 —
            사용자가 카드 앱의 '결제 예정 금액'을 보여 주면 그 금액으로 맞춘다(일부 결제·리볼빙처럼 우리 계산이
            못 따라가는 경우). 할부 몫은 카드값(bill)에 또 들어가면 두 번 세므로, 할부는 그 달 금액만 고친다.
          */
          /*
            **기록 한 줄의 날짜를 바로잡기**(2026-09-21). 문구에 결제 날짜가 없는 문자(자동납부)는
            받은 날로 적히는데, 카드 앱에는 진짜 결제일이 찍혀 있다. 사용자가 그 화면을 보여 주면
            Claude가 날짜만 고쳐 준다 — 금액·적요 조각으로 그 줄 하나를 찾아서.
            같은 금액이 여럿이면(2건 이상) 건드리지 않는다. 잘못 고치는 게 안 고치는 것보다 나쁘다.
          */
          if (m.kind === "fixdate") {
            const want = String(m.amount);
            const hits = (d.expenses || []).filter((e) => String(e.amount) === want
              && (!m.on || e.date === m.on)
              && (!m.memo || String(e.memo || "").includes(m.memo)));
            if (hits.length !== 1) {
              logs.push({ at: Date.now(), id: m.id, text: `${Number(m.amount).toLocaleString("ko-KR")}원 기록을 하나로 못 찾아 날짜를 안 고쳤어요(${hits.length}건)` });
              continue;
            }
            const was = hits[0].date;
            d = { ...d, expenses: d.expenses.map((e) => (e.id === hits[0].id ? { ...e, date: m.date, dateRepaired: was } : e)) };
            logs.push({ at: Date.now(), id: m.id, text: `${hits[0].memo || Number(m.amount).toLocaleString("ko-KR") + "원"} 날짜를 ${was} → ${m.date}로 고쳤어요` });
            notes.push(`${hits[0].memo || "기록"} 날짜를 고쳤어요`);
            done.push(m.id);
            continue;
          }
          if (m.kind === "cardbill") {
            // 결제일만 보낼 수도 있다(금액 없이) — 그땐 카드값을 건드리지 않는다
            const hasBill = m.bill != null && Number.isFinite(Number(m.bill));
            const bill = Math.max(0, Number(m.bill) || 0);
            let fixedNote = "";
            let fixes = d.fixedExpenses || [];
            if (m.install && m.install.name && m.install.month && Number(m.install.amount) > 0) {
              const f = fixes.find((x) => String(x.name).includes(m.install.name) && (x.paymentMethod || "cash") === "card" && x.cardId === card.id);
              if (f) {
                fixes = fixes.map((x) => (x.id === f.id ? reprojectInstallment(x, m.install.month, Number(m.install.amount)) : x));
                fixedNote = ` · ${f.name} ${m.install.month.slice(5)}월 ${Number(m.install.amount).toLocaleString("ko-KR")}원(남은 회차 다시 계산)`;
              }
            }
            /*
              **알림이 안 오는 것은 '그 달 한 줄'로 적는다**(2026-09-17, 사용자와 합의 — 대중교통·하이패스).
              건수는 수십 건인데 알림이 없고 금액이 달마다 다르다. 같은 달 줄이 이미 있으면 새로 만들지 않고
              금액만 갱신한다(달이 끝날 때까지 오른다). 대중교통이 이미 이 방식이다(linkedTransitMonth).
              **카드값은 안 건드린다** — 카드값은 카드 앱 숫자로 맞춘 것이라 여기서 또 더하면 두 번 잡힌다.
            */
            let exps = d.expenses || [];
            const rowNames = [];
            let seq = 0;
            for (const row of m.rows || []) {
              const amount = Number(row.amount);
              if (!row.name || !/^\d{4}-\d{2}$/.test(String(row.month || "")) || !(amount > 0)) continue;
              const key = `${row.name}:${row.month}`;
              const memo = `${Number(row.month.slice(5, 7))}월 ${row.name}`;
              const prevRow = exps.find((e) => e.linkedMonthly === key);
              if (prevRow) {
                exps = exps.map((e) => (e.id === prevRow.id ? { ...e, amount, memo, cardId: card.id, auto: true } : e));
              } else {
                const last = new Date(Number(row.month.slice(0, 4)), Number(row.month.slice(5, 7)), 0).getDate();
                const cat = (d.categories || []).find((c) => c.name === (row.category || "교통"))?.id || null;
                exps = [...exps, { id: "e" + (Date.now() + seq++), amount, categoryId: cat, date: `${row.month}-${String(last).padStart(2, "0")}`,
                  memo, paymentMethod: "card", cardId: card.id, linkedBalanceId: null, linkedMonthly: key, auto: true }];
              }
              rowNames.push(`${memo} ${amount.toLocaleString("ko-KR")}원`);
            }
            /*
              **결제일 전에 미리 낸 지난달 할부 몫**(`prevPaid`, 2026-11-03 — 현대카드 11/12분을 11/1~2에 즉시결제).
              카드 앱 숫자(bill)엔 할부를 빼고 넣으므로, 지난달 할부 몫을 냈다는 건 따로 적어야 한다. 안 적으면
              결제일까지 prevPortion으로 한 번 더 잡힌다(결제 확인 문자가 없으면 앱이 알 길이 없다).
            */
            let prevNote = "";
            let installPaid = card.installPaid || {};
            if (m.prevPaid) {
              const pm = monthKeyOffset(monthKey(new Date()), -1);
              const sum = fixes
                .filter((f) => (f.paymentMethod || "cash") === "card" && f.totalMonths > 0 && f.cardId === card.id && fixedInfo(f, pm).active)
                .reduce((s, f) => s + Number(fixedInfo(f, pm).amount), 0);
              installPaid = { ...installPaid, [pm]: sum };
              prevNote = ` · ${Number(pm.slice(5))}월 할부 몫 ${sum.toLocaleString("ko-KR")}원은 낸 것으로`;
            }
            const was = Number(card.bill || 0);
            // syncedAtMs — '카드 앱 숫자와 맞춘 때'. 홈이 "카드 앱과 2시간 전 맞춤"으로 보여 준다(오래되면 경고)
            const payDay = Number(m.payDay) >= 1 && Number(m.payDay) <= 31 ? Number(m.payDay) : undefined;
            d = { ...d, expenses: exps, fixedExpenses: fixes,
              cards: d.cards.map((c) => (c.id === card.id
                ? { ...c, ...(hasBill ? { bill, paidAtMs: Date.now(), syncedAtMs: Date.now() } : {}), ...(payDay ? { payDay } : {}),
                    ...(m.prevPaid ? { installPaid } : {}) }
                : c)) };
            const what = hasBill
              ? `카드값을 ${was.toLocaleString("ko-KR")}원 → ${bill.toLocaleString("ko-KR")}원으로 맞췄어요`
              : `결제일을 매달 ${payDay}일로 적었어요`;
            logs.push({ at: Date.now(), id: m.id, text: `${card.name} ${what}${m.memo ? ` (${m.memo})` : ""}${fixedNote}${prevNote}${rowNames.length ? ` · ${rowNames.join(", ")} 기록(카드값은 그대로)` : ""}` });
            notes.push(`${card.name} ${hasBill ? `카드값을 ${bill.toLocaleString("ko-KR")}원으로 맞췄어요` : `결제일 ${payDay}일`}`);
            done.push(m.id);
            continue;
          }
          /*
            **못 읽었으면 '적용함'으로 적지 않는다**(2026-09-16). 옛 화면(할부만 있는 명세서를 못 읽던 판)이
            그 파일을 먼저 받아 넘기면서 적용함으로 적어 버렸고, 새 화면이 된 뒤엔 '이미 넣음'으로 건너뛰어
            롯데 할부가 영영 안 들어갔다. 못 읽은 건 남겨 두고 다음에 다시 해 본다.
          */
          const plan = reconcileStatement(d, card.id, parseStatement(m.text), Date.now(), { prepaid: !!m.prepaid });
          if (!plan) {
            logs.push({ at: Date.now(), id: m.id, text: `${card.name} 명세서를 못 읽었어요 — 다음에 다시 해 봐요` });
            continue;
          }
          d = plan.next;
          const s = plan.summary;
          const inst = s.installFixes.map((f) => `${f.name} ${Number(f.after).toLocaleString("ko-KR")}원`).join(", ");
          logs.push({ at: Date.now(), id: m.id, text: `${card.name} ${s.prepaid ? "미리 낸 " : ""}명세서 ${s.rows}건(${s.statementTotal.toLocaleString("ko-KR")}원) — ${s.added}건 넣고 카드값 ${s.billAfter.toLocaleString("ko-KR")}원으로${inst ? ` · 할부 ${inst}` : ""}${s.prepaid ? " · 이번 달 할부는 낸 것으로" : ""}${s.extra.length ? ` · 명세서에 없는 앱 기록 ${s.extra.length}건(${s.extra.map((e) => `${e.date.slice(5)} ${e.memo || ""} ${Number(e.amount).toLocaleString("ko-KR")}원`).join(", ")})` : ""}` });
          notes.push(`${card.name} 명세서를 맞췄어요(${s.added}건 넣음)`);
          done.push(m.id);
        }
        if (d !== dataRef.current) persist(d);
        markApplied(done, logs);
        if (notes.length) showToast(`Claude가 넣어 둔 ${notes.join(" · ")}`);
      } finally {
        busy = false;
      }
    };
    run();
    const onVis = () => { if (document.visibilityState === "visible") run(); };
    window.addEventListener("passbook-native-resume", run);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("passbook-native-resume", run);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  /*
    **위젯에서 누른 대중교통**(2026-12-02, 껍데기 1.16). 껍데기는 누른 시각만 모아 두고(TransitTaps.kt), 여기서 켤 때·돌아올 때·15초마다
    가져와 넣는다(lib/transit.js applyWidgetTaps — transitLastTapMs보다 뒤의 것만이라 두 번 안 들어간다). 넣은 뒤에 껍데기 쪽을 지운다.
  */
  useEffect(() => {
    if (!loaded) return;
    const run = () => {
      const taps = transitTaps();
      if (!taps.length || !dataRef.current) return;
      const r = applyWidgetTaps(dataRef.current, taps);
      if (r) {
        persist(r.data);   // dataRef도 persist가 바꾼다 — 여기서 또 넣으면 카테고리·대중교통 정리 전 것으로 되돌아간다
        if (r.count) showToast(`위젯에서 누른 대중교통 ${r.count}번을 넣었어요`);
      }
      ackTransitTaps(Math.max(...taps.map(Number)));
    };
    run();
    const onVis = () => { if (document.visibilityState === "visible") run(); };
    window.addEventListener("passbook-native-resume", run);
    document.addEventListener("visibilitychange", onVis);
    const tick = inNativeApp() ? setInterval(() => { if (document.visibilityState === "visible") run(); }, 15000) : null;
    return () => {
      if (tick) clearInterval(tick);
      window.removeEventListener("passbook-native-resume", run);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const toastTimer = useRef(null);
  const showToast = (msg) => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    // 긴 문구는 읽을 만큼 띄운다(2026-12-23) — 카드값 결제 확인처럼 두세 줄짜리도 1.8초 만에 사라졌다
    toastTimer.current = setTimeout(() => setToast(""), Math.min(9000, Math.max(1800, 900 + String(msg).length * 55)));
  };

  const T = (data && THEMES[data.theme]) || THEMES.dark;
  useEffect(() => { applyThemeVars(T); }, [T]);

  /*
    자동 백업 — 화면을 벗어날 때 한 번.

    데이터가 바뀔 때마다 저장하면 글자 하나 칠 때마다 파일을 쓴다. 기록을
    남기고 앱을 닫는 게 가장 흔한 흐름이라, 그 순간이 데이터가 가장 최신인
    지점이다. 껍데기 앱이 없으면(크롬으로 열었으면) 아무 일도 안 한다.
  */
  useEffect(() => {
    if (!data?.onboarded) return;   // 처음 설정 전의 빈 가계부로 그날 백업을 덮어쓰지 않는다(2026-12-23)
    const dump = () => saveBackup(data);
    window.addEventListener("passbook-native-pause", dump);
    const onHide = () => {
      if (document.visibilityState === "hidden") dump();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("passbook-native-pause", dump);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [data]);

  if (loadError) throw loadError;
  if (!loaded || !data) {
    return (
      <ThemeContext.Provider value={DARK}>
        <div style={{ background: DARK.bg, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ color: DARK.cream, fontFamily: F.body }}>불러오는 중…</div>
        </div>
      </ThemeContext.Provider>
    );
  }

  if (!data.onboarded) {
    return (
      <ThemeContext.Provider value={T}>
        <Suspense fallback={<LoadingGate T={T} />}>
          <Onboarding data={data} persist={persist} />
        </Suspense>
      </ThemeContext.Provider>
    );
  }

  const nowMonthKey = monthKey(new Date());
  if (data.lastSeenMonth && data.lastSeenMonth !== nowMonthKey) {
    return (
      <ThemeContext.Provider value={T}>
        <Suspense fallback={<LoadingGate T={T} />}>
          <MonthWrapUp data={data} persist={persist} wrapKey={data.lastSeenMonth} />
        </Suspense>
      </ThemeContext.Provider>
    );
  }

  // 내 돈 계산은 따로 보는 통장·카드(데이트 통장, data.js personalView)를 뺀 보기로 한다 — 기록은 data 그대로
  const pdata = personalView(data);
  const pot = potSummary(data, monthKey(new Date()));
  const today = new Date();
  const todayStr = todayISO();
  const curKey = monthKey(today);
  const cycleLen = daysInMonthKey(curKey);
  const dayIntoCycle = today.getDate();

  const cycleExpenses = pdata.expenses.filter((e) => e.date.slice(0, 7) === curKey && !e.isReceivable);
  // 정기결제 "카드반영"은 하루 몫에서 이미 뺀 고정지출이라 오늘 쓴 돈이 아니다 — 누르는 날이 "오늘"을 부풀리지 않게(2026-10-02 점검)
  // 하이패스·대중교통 '그 달 한 줄'(linkedMonthly·linkedTransitMonth)은 한 달 치를 말일에 적은 것이라 오늘 쓴 돈이 아니다(2026-11-30)
  const todaySpent = cycleExpenses.filter((e) => e.date === todayISO() && !e.isCardAdjustment && !e.linkedMonthly && !e.linkedTransitMonth).reduce((s, e) => s + netAmount(e), 0);
  const normalSpent = cycleExpenses.filter((e) => (e.paymentMethod || "cash") !== "card").reduce((s, e) => s + netAmount(e), 0);
  // isCardAdjustment 항목(정기결제 "카드반영")은 제외 — fixedSumAll이 이 금액을 매달
  // 이미 반영 여부와 무관하게 미리 포함하고 있어서, 여기서도 더하면 이중 계산됨.
  const cardSpentThisCycle = cycleExpenses.filter((e) => (e.paymentMethod || "cash") === "card" && !e.isCardAdjustment).reduce((s, e) => s + netAmount(e), 0);

  /*
    카드로 대신 내주고 돌려받은 돈.

    카드 지출은 spent에 cardBillTotal(카드사에 낼 실제 청구액)로 들어간다.
    청구액은 돌려받은 것과 무관하게 전액 그대로라 netAmount로는 안 빠진다.
    그래서 이 몫만 따로 한 번 뺀다 — 카드값은 나가지만 그만큼 통장으로
    이미 들어왔으니, 이번 달 내 주머니에서 실제로 줄어든 돈은 그 차액이다.

    (현금으로 대신 낸 것은 normalSpent가 이미 net이라 여기서 세면 두 번 뺀다)
  */
  const cardReimbursedThisCycle = cycleExpenses.filter((e) => (e.paymentMethod || "cash") === "card").reduce((s, e) => s + Number(e.reimbursedAmount || 0), 0);
  const reimbursedThisCycle = cycleExpenses.reduce((s, e) => s + Number(e.reimbursedAmount || 0), 0);

  const cards = pdata.cards && pdata.cards.length ? pdata.cards : [{ id: "card1", name: "카드", bill: 0 }];
  /*
    **이번 달은 그냥 안 내고 넘어가는 것**(2026-09-19, 사용자: "모임회비 같은 건 가끔 여유가 없어서
    모른척 넘어갈 때도 있어. 안 내고 다음 달 되면 그대로 패스").

    '건너뛰기'를 누른 달은 **계산에서 통째로 뺀다** — 남은 고정지출에도, 여유에도 안 들어간다.
    달이 바뀌면 저절로 다시 나타난다(달별로 적어 두므로). 못 낸 돈이 다음 달로 쌓이지 않는다.
  */
  const skippedThis = (f) => !!(f.skipMonths && f.skipMonths[curKey]);
  const fixedSkipped = pdata.fixedExpenses.map((f) => ({ ...f, info: fixedInfo(f, curKey) })).filter((f) => f.info.active && skippedThis(f));
  const fixedActiveAll = pdata.fixedExpenses.map((f) => ({ ...f, info: fixedInfo(f, curKey) })).filter((f) => f.info.active && !skippedThis(f));
  const fixedActive = fixedActiveAll.filter((f) => (f.paymentMethod || "cash") !== "card");
  const fixedCardActive = fixedActiveAll.filter((f) => (f.paymentMethod || "cash") === "card");
  const fixedCardInstallment = fixedCardActive.filter((f) => f.totalMonths > 0);
  const fixedCardRecurring = fixedCardActive.filter((f) => !f.totalMonths);
  // "카드 매달반복" 항목은 반영(카드반영) 전에는 예측치로 fixedSum에 잡아두지만,
  // 일단 반영되면 그 금액이 c.bill(→cardBillTotal)에 실제로 들어가므로 여기서는 빼야 함.
  // 안 그러면 반영한 달에 spent에서 그 항목이 두 번(예측치+실제치) 잡히는 이중계산이 생김.
  const fixedCardRecurringUnpaid = fixedCardRecurring.filter((f) => !(f.paidMonths && f.paidMonths[curKey]));
  const fixedSum = fixedActive.reduce((s, f) => s + Number(f.info.amount), 0) + fixedCardRecurringUnpaid.reduce((s, f) => s + Number(f.info.amount), 0);
  const fixedSumAll = fixedActiveAll.reduce((s, f) => s + Number(f.info.amount), 0);
  /*
    **홈 오른쪽 위 '이번 달 쓴 돈'은 정말 쓴 돈만 센다**(2026-10-02, 사용자: "우측 상단에 이번달에 쓴 돈 안 맞지 않아?").
    예전엔 이번 달 고정지출을 **아직 안 나간 것까지 전부**(+ 할부 몫) 더해서 2일차에 327만 원이 떴다 — 달력·내역의
    '총 지출'(기록한 지출)과도 달랐다. 이제 = 지출 기록(현금·카드, 정산받은 돈 뺀 것, 정기결제 카드반영 포함 —
    달력·내역과 같은 숫자) + **이번 달에 실제로 나간 고정지출**(처리 완료한 현금 고정지출; 카드 정기결제는 반영
    기록이 이미 지출에 들어 있고, 카드 할부는 지난 결제의 상환이라 안 센다). 미리 낸(지난달 말에 낸) 것은 그때 나간 돈이다.
  */
  const cardSpentAll = cycleExpenses.filter((e) => (e.paymentMethod || "cash") === "card").reduce((s, e) => s + netAmount(e), 0);
  const recordedSpent = normalSpent + cardSpentAll;
  const fixedPaidSum = fixedActive.reduce((s, f) => {
    const mark = f.paidMonths && f.paidMonths[curKey];
    if (!mark) return s;
    const entry = (pdata.balanceEntries || []).find((b) => b.id === mark);
    if (entry && String(entry.date).slice(0, 7) !== curKey) return s;
    return s + Number(f.info.amount);
  }, 0);
  const totalSpentThisMonth = recordedSpent + fixedPaidSum;

  const cardTotals = cards.map((c) => {
    // f.cardId가 (예: JSON 백업을 통해 들어온) 이미 삭제된 카드를 가리키면 어느 카드와도
    // 매칭이 안 돼서 이 할부 몫이 예산 계산에서 통째로 조용히 빠짐 — 유효하지 않으면
    // 첫 카드로 몰아서 최소한 어딘가엔 집계되게 함.
    const installThisMonth = fixedCardInstallment
      .filter((f) => (f.cardId && cards.some((cc) => cc.id === f.cardId) ? f.cardId : cards[0]?.id) === c.id)
      .reduce((s, f) => s + Number(f.info.amount), 0);
    /*
      **'결제하기'로 이미 낸 이번 달 할부 몫은 뺀다**(2026-09-13).

      결제하기는 일시불(bill)과 이번 달 할부 몫을 같이 내는데, bill만 0으로 돌리고 할부 몫은
      매번 새로 계산돼서 **내자마자 그대로 다시 떴다.** 버튼이 살아 있어 또 누르면 할부가
      통장에서 두 번 빠졌고, 여유와 통장 기준 여유도 이미 낸 할부를 한 번 더 뺐다.
      낸 금액을 달별로 적어 두고(installPaid) 그만큼만 뺀다 — 낸 뒤 새 할부가 생기면 그건 남는다.
    */
    const curPortion = Math.max(0, installThisMonth - Number(c.installPaid?.[curKey] || 0));
    /*
      **제때 내는 카드는 지난달 할부 몫이 이번 달 결제일에 나간다**(2026-10-01, 사용자: 현대카드 데스크탑 할부
      9월분 96,418원이 10/12에 나가는데 홈엔 10월분 95,162원만 떴다). 달이 바뀌면 지난달 몫이 안 낸 카드값에서
      통째로 빠지고 있었다. 결제일까지는 남기고, 결제 확인이 그 몫을 낸 것으로 적으면(installPaid[지난달]) 빠진다.
      결제일이 지나도 확인이 없으면 낸 것으로 본다(알림을 놓쳐도 영영 남지 않게). 결제일을 모르면 예전처럼.
      한 달 일찍 내는 카드(롯데)는 지난달 몫을 이미 지난달에 냈다.
    */
    const prevMonth = monthKeyOffset(curKey, -1);
    const prevInstall = !c.earlyPay && Number(c.payDay) >= 1 && dayIntoCycle <= Number(c.payDay)
      ? pdata.fixedExpenses
          .filter((f) => (f.paymentMethod || "cash") === "card" && f.totalMonths > 0 && f.cardId === c.id && fixedInfo(f, prevMonth).active)
          .reduce((s, f) => s + Number(fixedInfo(f, prevMonth).amount), 0)
      : 0;
    const prevPortion = Math.max(0, prevInstall - Number(c.installPaid?.[prevMonth] || 0));
    // fixedPortion = 카드값에 든 할부 전부(지난달 몫 + 이번 달 몫). '할부 N원 포함'·결제하기·맞추기가 이걸 쓴다
    const fixedPortion = curPortion + prevPortion;
    /*
      **카드값은 이번 달 그 카드 기록 합보다 작을 수 없다**(2026-10-26, 사용자: "갑자기 13만원씩 차이 나는게 맞아?
      그럼 내가 목표로 하던 돈 관리 프로그램이 의미가 없잖아").
      카드값(bill)은 더하고·빼고·덮어쓰는 길이 여럿인 누적 한 칸이라 하나만 새도 조용히 어긋난다. 10월엔 기록은 카드 앱과
      103원 차이였는데 bill만 128,437원 적었다(휴대폰요금 58,220이 '처리 완료'로 넘어가며 bill엔 안 붙음 등).
      안 낸 카드값엔 적어도 이번 달 그 카드로 쓴 돈이 다 들어 있어야 하므로, 기록 합(monthUse)보다 작으면 기록 합으로 센다.
      예외 — 이번 달 쓴 것을 이미 낸 경우엔 작은 게 맞다: 홈 '결제하기'로 다 냈거나(paidAllMs), 결제일 이틀 뒤부터
      결제 확인이 왔으면(paidLog — 이번 달 쓴 것을 미리 일부 낸 것) 바닥을 안 깐다.
    */
    const monthUse = cycleExpenses
      .filter((e) => (e.paymentMethod || "cash") === "card" && e.cardId === c.id)
      .reduce((s, e) => s + Number(e.amount), 0);
    const billRaw = Number(c.bill || 0);
    const prevUse = pdata.expenses
      .filter((e) => (e.paymentMethod || "cash") === "card" && e.cardId === c.id && !e.isReceivable && e.date.slice(0, 7) === monthKeyOffset(curKey, -1))
      .reduce((s, e) => s + Number(e.amount), 0);
    const billEff = effectiveBill(c, monthUse, curKey, prevUse, dayIntoCycle);
    const billGap = billEff - billRaw;
    const total = billEff + fixedPortion;
    /*
      **다음 결제일에 실제로 나가는 돈과 그 뒤에 나갈 돈을 가른다**(2026-10-01, 사용자: "면세점 할부 다음달부터 결제인데").
      안 낸 카드값은 '지금 통장으로 다 내면'이라 전부 합치지만, 카드는 1일~말일 사용분이 다음 달 결제일에 청구된다.
      결제일 전이면 이번 결제일엔 **지난달 사용분(일시불 − 이번 달 기록 + 지난달 할부 몫)**만 나가고, 이번 달에 쓴 것과
      새로 산 할부의 첫 회차는 그다음 달 결제일에 나간다. 합(total)은 안 바뀐다 — 보여 주기만 나눈다.
      한 달 일찍 내는 카드(롯데)나 결제일을 모르면 안 가른다. 결제일이 지났으면 이번 달 사용분이 곧 다음 결제다.
    */
    const canSplit = !c.earlyPay && Number(c.payDay) >= 1 && dayIntoCycle <= Number(c.payDay);
    const dueNow = canSplit ? Math.min(total, Math.max(0, billEff - monthUse) + prevPortion) : total;
    return { ...c, billEff, billGap, curPortion, prevPortion, fixedPortion, total, dueNow, dueLater: total - dueNow };
  });
  const cardBillTotal = cardTotals.reduce((s, c) => s + c.total, 0);

  const prevKey = monthKeyOffset(curKey, -1);
  const prevMonthExpenses = pdata.expenses.filter((e) => !e.isReceivable && e.date.slice(0, 7) === prevKey);
  // totalSpentThisMonth과 같은 방식으로 계산해야 공평한 비교가 됨 — "카드반영"으로 생긴
  // isCardAdjustment 항목은 fixedSumAll(예측치) 쪽에서 이미 잡고 있어서, 실제 지출
  // 합산에서까지 더하면 이중계산됨. 예전엔 이 구분 없이 그냥 다 더해서, 카드반영을 쓴
  // 달일수록 "지난달 총 지출"이 실제보다 부풀려져 있었음.
  const prevNormalSpent = prevMonthExpenses.filter((e) => (e.paymentMethod || "cash") !== "card").reduce((s, e) => s + netAmount(e), 0);
  const prevCardSpent = prevMonthExpenses.filter((e) => (e.paymentMethod || "cash") === "card" && !e.isCardAdjustment).reduce((s, e) => s + netAmount(e), 0);
  const prevFixedSum = pdata.fixedExpenses.map((f) => fixedInfo(f, prevKey)).filter((i) => i.active).reduce((s, i) => s + Number(i.amount), 0);
  const prevTotalSpent = prevNormalSpent + prevCardSpent + prevFixedSum;
  // 홈 화면의 "지난달 대비"는 이번 달 지금까지(진행 중)와 지난달 전체(이미 끝난 달)를
  // 그냥 비교하면 월초일수록 무조건 크게 줄어든 것처럼 보임(비교 기간 길이가 다르니까) —
  // 달력 탭의 "지난달 이맘때보다"처럼 지난달도 오늘과 같은 날짜까지만 잘라서 비교해야
  // 공평함. 고정지출은 날짜 단위로 나뉘는 개념이 아니라(한 달치가 통째로 잡힘) 안 자름.
  const prevCutoff = Math.min(dayIntoCycle, daysInMonthKey(prevKey));
  const prevNormalSpentToDate = prevMonthExpenses.filter((e) => (e.paymentMethod || "cash") !== "card" && Number(e.date.slice(8, 10)) <= prevCutoff).reduce((s, e) => s + netAmount(e), 0);
  const prevCardSpentToDate = prevMonthExpenses.filter((e) => (e.paymentMethod || "cash") === "card" && !e.isCardAdjustment && Number(e.date.slice(8, 10)) <= prevCutoff).reduce((s, e) => s + netAmount(e), 0);
  const prevTotalSpentToDate = prevNormalSpentToDate + prevCardSpentToDate + prevFixedSum;
  // 홈 '이번 달 쓴 돈' 보기(homeFocus = spent)의 비교 — recordedSpent(기록한 지출 전부, 카드반영 포함)와 **같은 기준**으로 지난달 1~같은 날까지.
  // prevTotalSpentToDate는 지난달 고정지출 한 달치를 통째로 더해서 이번 달 '나간 고정만'과 견주면 기준이 어긋난다(라벨-계산 어긋남 병)
  const prevRecordedToDate = prevMonthExpenses.filter((e) => Number(e.date.slice(8, 10)) <= prevCutoff).reduce((s, e) => s + netAmount(e), 0);

  const spent = normalSpent + fixedSum + cardBillTotal - cardReimbursedThisCycle;
  const spendingGoal = pdata.spendingGoal || 0;
  const hasGoal = spendingGoal > 0;
  const remaining = spendingGoal - spent;
  const budgetRatio = hasGoal ? Math.min(spent / spendingGoal, 1.2) : (spent > 0 ? 1.2 : 0);
  const receivables = pdata.expenses.filter((e) => e.isReceivable && !e.settled);

  const accounts = pdata.accounts && pdata.accounts.length ? pdata.accounts : [{ id: "acc1", name: "통장", initialBalance: 0 }];
  const accountTotals = accounts.map((a) => {
    const aIn = (pdata.balanceEntries || []).filter((b) => (b.accountId || accounts[0]?.id) === a.id && b.type === "in").reduce((s, b) => s + Number(b.amount), 0);
    const aOut = (pdata.balanceEntries || []).filter((b) => (b.accountId || accounts[0]?.id) === a.id && b.type === "out").reduce((s, b) => s + Number(b.amount), 0);
    return { ...a, balance: Number(a.initialBalance || 0) + aIn - aOut };
  });
  const accountBalance = accountTotals.reduce((s, a) => s + a.balance, 0);

  const unpaidFixed = [...fixedActive, ...fixedCardRecurring].filter((f) => !(f.paidMonths && f.paidMonths[curKey]));
  const unpaidFixedSum = unpaidFixed.reduce((s, f) => s + Number(f.info.amount), 0);
  /*
    **월급 기준 — 이 앱을 만든 이유**(2026-09-14).

    사용자는 "다음 달 월급이 들어온다는 전제로" 카드를 쓴다. 카드는 1일~말일에 쓴 게 다음 달에
    청구되고, 월급은 말일~다음 달 3일에 들어와 그 청구와 다음 달 고정지출을 낸다. 그래서
      카드로 더 써도 되는 돈 = 곧 들어올 월급 − 다음 달 통장 고정지출 − 이번 달 카드값
    이번 달 카드값 = 이번 달 일시불(정기결제 카드반영 기록 제외 — 아래 정기결제로 센다)
                   + 이번 달 카드 할부 몫 + 이번 달 카드 정기결제.
    카드 'bill'을 안 쓰는 이유 — bill은 '결제하기'를 누를 때까지 쌓이는 한 칸이라 어느 달에
    쓴 건지 모른다. 결제일(예: 14일)에 누르면 그달 1~13일 쓴 것까지 0이 됐다.
  */
  const nextKey = monthKeyOffset(curKey, 1);
  const monthlyPay = Number(pdata.monthlyPay || 0);
  const payIn = findPayDeposit(pdata.balanceEntries, monthlyPay, curKey);
  const nextPay = payIn ? Number(payIn.amount) : monthlyPay;
  /*
    **다음 달 몫을 이미 미리 낸 것은 빼야 한다**(2026-09-20, 사용자: "모임 회비 같은 건 저번 달
    월말에 미리 내는 경우도 있는데 그럴 땐 어떻게?"). 미리 내면 통장에서는 그달에 이미 나갔는데
    다음 달 고정지출에 그대로 남아 있어서 **두 번 빠졌다.** 다음 달로 처리 표시(paidMonths[nextKey])나
    건너뛰기(skipMonths[nextKey])가 된 것은 다음 달 예상에서 뺀다.
  */
  const nextDone = (f) => !!(f.paidMonths && f.paidMonths[nextKey]) || !!(f.skipMonths && f.skipMonths[nextKey]);
  const nextFixedCash = pdata.fixedExpenses
    .filter((f) => (f.paymentMethod || "cash") !== "card" && !nextDone(f))
    .map((f) => fixedInfo(f, nextKey))
    .filter((i) => i.active)
    .reduce((s, i) => s + Number(i.amount), 0);
  // 다음 달 카드 고정지출(할부 몫 + 정기결제). 청구는 그다음 달이지만 다음 달에 어차피 긁히는 돈이라
  // '월급 들어온 뒤 여유'에서는 미리 뺀다(2026-09-14 사용자 지적 — 빠져 있었다)
  const nextFixedCard = pdata.fixedExpenses
    .filter((f) => (f.paymentMethod || "cash") === "card" && !nextDone(f))
    .map((f) => fixedInfo(f, nextKey))
    .filter((i) => i.active)
    .reduce((s, i) => s + Number(i.amount), 0);
  /*
    할부를 한 달 일찍 내는 카드(earlyPay — 롯데카드)는 이번 달 할부를 이번 달에 이미 통장에서 낸다. 그래서
    '통장 없이 월급만으로'에선 이번 달 몫 대신 **다음 달 몫**을 다음 달 월급이 낸다.
  */
  const earlyCardIds = new Set(cards.filter((c) => c.earlyPay).map((c) => c.id));
  const cardInstallThisMonth = fixedCardInstallment.filter((f) => !earlyCardIds.has(f.cardId)).reduce((s, f) => s + Number(f.info.amount), 0);
  const earlyNextInstall = pdata.fixedExpenses
    .filter((f) => (f.paymentMethod || "cash") === "card" && f.totalMonths > 0 && earlyCardIds.has(f.cardId))
    .map((f) => fixedInfo(f, nextKey)).filter((i) => i.active).reduce((s, i) => s + Number(i.amount), 0);
  const cardRecurThisMonth = fixedCardRecurring.reduce((s, f) => s + Number(f.info.amount), 0);
  const cardThisMonth = cardSpentThisCycle + cardInstallThisMonth + cardRecurThisMonth;
  const payLeft = nextPay - nextFixedCash - cardThisMonth - earlyNextInstall;
  // 이번 달 몫 월급(지난달 말~이번 달 초)이 아직 안 들어왔으면, 통장 식은 곧 들어올 그 돈을 더해서 본다
  const prevPayIn = findPayDeposit(pdata.balanceEntries, monthlyPay, prevKey);
  const payPending = monthlyPay > 0 && !prevPayIn && dayIntoCycle <= 5 ? monthlyPay : 0;

  /*
    **홈의 큰 숫자를 여기서 낸다**(2026-09-17). 위젯과 아침 알림도 같은 값을 써야 해서다 —
    화면 안에서 계산하면 네이티브로 넘길 때 한 벌 더 만들게 되고, 두 벌은 언젠가 반드시 갈라진다.
      지금 통장으로 다 내면(bankLeft) = 통장 + 아직 안 들어온 이번 달 월급 − 안 낸 카드값 − 안 나간 고정지출
      카드로 더 써도 되는 돈(canSpend) = bankLeft + 다음 달 월급 − 다음 달 고정지출(통장 + 카드)
  */
  /*
    **다음 카드 결제일** — 위젯·아침 알림이 "10/12에 1,067,874원 나가요"라고 알려 주는 데 쓴다.
    낼 게 있는 카드 중 가장 가까운 것 하나. 결제일을 안 적은 카드는 알 수 없어서 뺀다.
  */
  const dueList = cardTotals
    // 그날 **실제로 나가는 돈**(dueNow)만 — 안 낸 카드값 전체(total)를 쓰면 이번 달 쓴 것까지 결제일에 나가는 것처럼 알린다(2026-10-11: 9월분을 미리 냈는데 아침 알림이 "10/12 428,245원 나가요")
    .map((c) => ({ name: c.name, amount: c.dueNow, at: nextDayOfMonth(c.payDay) }))
    .filter((x) => x.at && x.amount > 0)
    .sort((a, b) => a.at.days - b.at.days);
  const due = dueList[0] ? { name: dueList[0].name, amount: dueList[0].amount, label: dueList[0].at.label, days: dueList[0].at.days, whenMs: dueList[0].at.when.getTime() } : null;

  /*
    **월급 말고 매달 들어오는 돈**(2026-10-03, 사용자: 청년도약계좌는 70만 원이 빠지는데 엄마가 20만 원을 매달 넣어 준다).
    고정지출은 통장에서 실제로 나가는 70만 원으로 두고(은행 알림과 짝이 맞아야 자동으로 처리된다), 그 돈이 들어오는 것은
    여기서 따로 센다. 이번 달 몫이 아직 안 들어왔으면 '통장으로 다 내면'에 더하고(곧 들어올 돈), 다음 달 몫은 다음 달
    월급처럼 더한다. 들어오면 그 입금이 통장 잔액에 있으니(은행 알림으로 자동 표시) 더하지 않는다.
  */
  const incomes = pdata.fixedIncomes || [];
  const incomePending = incomes.filter((i) => !(i.receivedMonths && i.receivedMonths[curKey]));
  const incomePendingSum = incomePending.reduce((s, i) => s + Number(i.amount), 0);
  const incomeNextSum = incomes.reduce((s, i) => s + Number(i.amount), 0);
  const bankLeft = accountBalance + payPending + incomePendingSum - cardBillTotal - unpaidFixedSum;
  const canSpend = bankLeft + (payIn ? 0 : nextPay) + incomeNextSum - nextFixedCash - nextFixedCard;
  /*
    **그중 현금·계좌이체로 쓸 수 있는 돈**(2026-11-07, 사용자: "지금 써도 되는 금액은 카드+현금 금액이라서 헷갈리더라고.
    계좌이체나 현금을 써야 될 때도 있으니깐"). 카드로 쓰면 다음 달 월급이 내지만, 현금·이체는 **지금 통장에서** 바로 나간다.
    그래서 월급이 들어오기 전에 통장에서 먼저 나갈 돈을 빼고 남는 만큼만 현금으로 쓸 수 있다.
      현금 = 통장 (+ 곧 들어올 이번 달 몫 월급·들어오는 돈) − 월급 전에 나갈 카드값 − 이번 달 남은 통장 고정지출
    월급 전에 나갈 카드값: 결제일이 이번 달 아직 안 온 카드는 그날 나가는 돈(dueNow). 결제일이 지났으면 다음 결제는
    다음 달이라 월급이 낸다 — 단 결제일이 1~5일이면 월급보다 먼저일 수 있어 안 낸 카드값 전부로 본다. 결제일을 모르거나
    한 달 일찍 내는 카드(롯데)도 전부로 본다(모자라게 보는 쪽이 안전하다). 카드 고정지출(정기결제)은 카드값으로 나가므로 뺀다.
    현금으로 쓴 돈도 전체 한도를 깎으므로, 전체(canSpend)보다 클 수 없다.
  */
  const cardDueOf = (c) => {
    const pd = Number(c.payDay);
    if (c.earlyPay || !(pd >= 1)) return c.total;
    if (dayIntoCycle <= pd) return c.dueNow;
    return pd <= 5 ? c.total : 0;
  };
  const cardDueBeforePay = cardTotals.reduce((s, c) => s + cardDueOf(c), 0);
  const unpaidFixedCash = unpaidFixed.filter((f) => (f.paymentMethod || "cash") !== "card");
  const unpaidFixedCashSum = unpaidFixedCash.reduce((s, f) => s + Number(f.info.amount), 0);
  const cashNow = accountBalance + payPending + incomePendingSum - cardDueBeforePay - unpaidFixedCashSum;
  const cashCan = Math.min(cashNow, canSpend);
  /*
    **현금 한도를 통장별로**(2026-11-07, 사용자: 국민은행엔 41만 원인데 이체 예정이 27만 원 — "기업은행 잔여금액 포함인가?").
    합친 숫자만 보이면 한 통장에서 다 쓸 수 있는 줄 안다. 통장마다 = 그 통장 잔액 − 그 통장에서 나갈 고정지출 − 그 통장에서 낼 카드값.
    고정지출은 적어 둔 통장(accountId, 없으면 첫 통장). 카드값은 그 카드의 결제 통장 — 통장 출금 알림 '○○카드'로 배운 값(payAccountId),
    없으면 통장 기록 적요에 그 카드 이름이 찍힌 가장 최근 출금의 통장. 그것도 없으면 '결제 통장 모름'으로 따로 적는다(아무 통장에서나 빼면 틀린다).
    곧 들어올 월급·들어오는 돈은 어느 통장으로 올지 몰라 따로 적는다. 통장별 합 + 모름 + 곧 들어올 돈 = cashNow.
  */
  const firstAccId = accountTotals[0]?.id;
  const cardWords = (name) => {
    const base = String(name).split(/[(（]/)[0].trim();
    const words = String(name).split(/[^가-힣A-Za-z0-9]+/).map((w) => w.replace(/카드$/, "")).filter((w) => w.length >= 2);
    return { base, words };
  };
  const payAccountOf = (c) => {
    if (c.payAccountId && accountTotals.some((a) => a.id === c.payAccountId)) return c.payAccountId;
    // 통장이 하나뿐이면 거기서 낼 수밖에 없다(2026-11-10 점검 — 통장 하나인데 '결제 통장 모름'으로 따로 빠졌다)
    if (accountTotals.length === 1) return accountTotals[0].id;
    const { base, words } = cardWords(c.name);
    const hit = (pdata.balanceEntries || [])
      .filter((b) => b.type === "out" && !b.isAdjustment && b.memo && b.accountId && (b.memo.includes(base) || (words.length >= 2 && words.filter((w) => b.memo.includes(w)).length >= 2)))
      .sort((x, y) => String(y.date).localeCompare(String(x.date)))[0];
    // 통장이 안 적힌 기록은 첫 통장으로 짐작하지 않는다(2026-11-09 — 롯데카드가 국민은행에서 빠지는 것으로 보였다)
    return hit && accountTotals.some((a) => a.id === hit.accountId) ? hit.accountId : null;
  };
  const cashByAccount = accountTotals.map((a) => {
    const fixedOut = unpaidFixedCash.filter((f) => (f.accountId && accountTotals.some((x) => x.id === f.accountId) ? f.accountId : firstAccId) === a.id)
      .reduce((s, f) => s + Number(f.info.amount), 0);
    const cardOut = cardTotals.filter((c) => payAccountOf(c) === a.id).reduce((s, c) => s + cardDueOf(c), 0);
    return { id: a.id, name: a.name, balance: a.balance, fixedOut, cardOut, left: a.balance - fixedOut - cardOut };
  });
  const cashCardUnknown = cardTotals.filter((c) => !payAccountOf(c) && cardDueOf(c) > 0).map((c) => ({ name: c.name, amount: cardDueOf(c) }));
  const cashIncoming = payPending + incomePendingSum;
  const daysLeft = Math.max(1, cycleLen - dayIntoCycle + 1);
  /*
    하루 몫 = **오늘 아침 기준**(오늘 쓴 돈을 되돌려 놓고 나눈 값). canSpend엔 오늘 쓴 돈이 이미 빠져 있어서,
    예전처럼 canSpend ÷ 남은 날로 하루 몫을 내고 홈 막대가 거기서 오늘 쓴 돈을 또 빼면 두 번 빠졌다
    (2026-11-30 말일: 더 써도 되는 돈 331,605 인데 '남은 하루 몫 260,265'). 이제 남은 하루 몫 = 하루 몫 − 오늘 = canSpend ÷ 남은 날(말일엔 canSpend 그대로).
  */
  const perDay = Math.floor(Math.max(0, canSpend + todaySpent) / daysLeft);
  const ahead = aheadQuota(canSpend, curKey, dayIntoCycle, cycleLen);   // 위젯·아침 알림이 내일부터 쓸 하루 몫(껍데기 1.18)
  const bankKnown = accountBalance !== 0 || accountTotals.some((a) => a.bankSync);
  /*
    **크기별 위젯(껍데기 1.8)이 보여 줄 식과 상태** — 홈 맨 위(Hero)·'한눈에' 목록과 같은 값이다.
    상태 문구도 여기서 정해 넘긴다(위젯이 따로 판단하면 홈은 '빠듯'인데 위젯은 '여유'가 된다).
      통장 + 월급 − 안 낸 카드값 − 남은 고정지출 − 다음 달 고정지출 = 카드로 더 써도 되는 돈
  */
  const widgetAvgDay = dayIntoCycle >= 3 ? Math.round((normalSpent + cardSpentThisCycle) / dayIntoCycle) : 0;
  const widgetShort = !!(monthlyPay || payIn) && canSpend < 0;
  const widgetTight = !widgetShort && widgetAvgDay > 0 && perDay < widgetAvgDay * 0.6;
  const widgetState = widgetShort ? "danger" : widgetTight || !bankKnown ? "warn" : "good";
  const widgetHead = !bankKnown ? "통장 잔액을 먼저 맞춰 주세요"
    : widgetShort ? "이번 달은 월급으로도 모자라요"
      : widgetTight ? "이번 달은 빠듯해요"
        : widgetAvgDay > 0 ? "이번 달은 여유 있어요!" : "";
  const widgetEq = {
    today: todaySpent, state: widgetState, head: widgetHead,
    bank: accountBalance + payPending + incomePendingSum,
    pay: (payIn ? 0 : nextPay) + incomeNextSum,
    card: cardBillTotal, fixedLeft: unpaidFixedSum, fixedNext: nextFixedCash + nextFixedCard,
    /*
      5×2 위젯(껍데기 1.15, 2026-12-01 — "왼쪽 빈 곳 아쉬워" → 최근 7일 막대): 오른쪽 칸 '통장'은 잔액 그대로(bal — bank엔 곧 들어올 월급이 섞여 라벨과 어긋난다),
      week = 엿새 전 ~ 오늘, 날마다 쓴 돈(오늘 쓴 돈 todaySpent와 같은 기준: 카드반영·'그 달 한 줄'·대리결제 뺌).
    */
    bal: accountBalance,
    // 위젯 대중교통 단추(1.16): 요금이 있을 때만. rides·amount = 이번 달 줄, 껍데기는 아직 안 넘긴 누름을 더해 보여 준다
    transit: Number(data.transitFare) > 0 ? (() => { const r = (data.expenses || []).find((e) => e.linkedTransitMonth === curKey); return { fare: Number(data.transitFare), rides: Number(r?.rides) || 0, amount: Number(r?.amount) || 0, month: curKey, lastMs: Number(data.transitLastTapMs) || 0 }; })() : null,
    week: Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const v = pdata.expenses.filter((e) => e.date === key && !e.isReceivable && !e.isCardAdjustment && !e.linkedMonthly && !e.linkedTransitMonth).reduce((s2, e) => s2 + netAmount(e), 0);
      return { d: i === 6 ? "오늘" : "일월화수목금토"[d.getDay()], v };
    }),
  };
  const hasPay = !!(monthlyPay || payIn);
  /*
    **위젯·아침 알림도 '쓴 돈' 중심으로**(2026-11-23, 껍데기 1.13 — 여자친구 폰). 홈 맨 위를 '이번 달 쓴 돈'으로 고른 폰(homeFocus "spent")은
    위젯·아침 알림도 그 숫자를 크게. 숫자는 홈 SpentHero와 같은 값을 그대로 넘긴다(껍데기는 옮기기만).
    '어제'는 껍데기가 아침 8시에 저장된 날짜(dateKey)를 보고 today/yday 중 고른다 — 요약은 앱을 연 때의 것이라서.
  */
  const ydayISO = (() => { const d = new Date(); d.setDate(d.getDate() - 1); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); })();
  const spentSummary = {
    focus: data.homeFocus === "spent" ? "spent" : "",
    spent: totalSpentThisMonth,
    cardSpent: recordedSpent - normalSpent, cashSpent: normalSpent, fixedOut: fixedPaidSum,
    diff: dayIntoCycle >= 3 && prevRecordedToDate > 0 ? recordedSpent - prevRecordedToDate : null,
    avgDay: dayIntoCycle >= 1 ? Math.round(recordedSpent / dayIntoCycle) : 0,
    yday: pdata.expenses.filter((e) => e.date === ydayISO && !e.isReceivable && !e.isCardAdjustment).reduce((s, e) => s + netAmount(e), 0),
    dateKey: todayStr, monthKey: curKey,
  };

  const processedSpent = spent - unpaidFixedSum;
  const realRemaining = spendingGoal - processedSpent;
  const realBudgetRatio = hasGoal ? Math.min(processedSpent / spendingGoal, 1.2) : (processedSpent > 0 ? 1.2 : 0);

  const ctx = {
    data, pdata, pot, persist, showToast, today, todayStr, curKey, prevKey, cycleLen, dayIntoCycle,
    cycleExpenses, normalSpent, fixedActive, fixedCardActive, fixedSkipped, fixedCardInstallment, fixedCardRecurring, fixedSum, fixedSumAll, cards, cardTotals, cardBillTotal, totalSpentThisMonth, recordedSpent, fixedPaidSum, prevTotalSpent, prevTotalSpentToDate, prevRecordedToDate, reimbursedThisCycle,
    nextKey, monthlyPay, payIn, nextPay, nextFixedCash, nextFixedCard, cardSpentThisCycle, cardInstallThisMonth, cardRecurThisMonth, cardThisMonth, payLeft, payPending,
    bankLeft, canSpend, cashNow, cashCan, cardDueBeforePay, unpaidFixedCashSum, cashByAccount, cashCardUnknown, cashIncoming, payAccountOf, daysLeft, perDay, bankKnown, hasPay, incomes, incomePending, incomePendingSum, incomeNextSum,
    spent, remaining, budgetRatio, receivables, accounts, accountTotals, accountBalance, spendingGoal, hasGoal, unpaidFixed, unpaidFixedSum, processedSpent, realRemaining, realBudgetRatio, todaySpent,
    pendingText, clearPendingText: () => setPendingText(null),
    // 번호가 아니라 알림 자체(문구+받은 시각)로 지운다 — 목록은 15초마다 늘고 자동 처리로
    // 줄기도 해서, 누르는 순간 번호가 당겨지면 엉뚱한 알림이 지워질 수 있었다
    inbox, dismissInbox: (item) => setInbox((prev) => prev.filter((p) => !(p.text === item.text && p.at === item.at))),
    // 사람이 누를 때만 보류 표시를 푼다 → 위의 자동 등록 효과가 지금 통장·카드로 다시 판단한다(payment-inbox '다시 붙여 보기')
    retryInbox: () => setInbox((prev) => prev.map(({ checked, ...rest }) => rest)),
  };

  const S = {
    appShell: { background: T.shadow ? T.bg : `radial-gradient(circle at 50% -10%, ${T.bg2}, ${T.bg} 60%)`, minHeight: "100vh", display: "flex", flexDirection: "column", fontFamily: F.body },
    screen: { flex: 1, overflowY: "auto", padding: "20px 16px 12px", paddingBottom: 90 },
    nav: { position: "fixed", bottom: 0, left: 0, right: 0, display: "flex", background: T.navBg, borderTop: `1px solid ${T.goldSoft}55`, backdropFilter: "blur(8px)", padding: "8px 4px calc(8px + env(safe-area-inset-bottom))" },
    toast: { position: "fixed", bottom: 84, left: "50%", transform: "translateX(-50%)", background: T.gold, color: T.onGold, padding: "8px 16px", borderRadius: 20, fontSize: 16, fontWeight: 600, boxShadow: "0 4px 16px rgba(0,0,0,0.3)", width: "max-content", maxWidth: "calc(100% - 32px)", textAlign: "center" },
  };

  return (
    <ThemeContext.Provider value={T}>
      <div style={S.appShell}>
        <NativeSummary s={{ canSpend, perDay, daysLeft, payLeft, bankLeft, hasPay, bankKnown, month: Number(nextKey.slice(5, 7)), due, ahead, ...widgetEq, ...spentSummary }} />
        <main style={S.screen}>
          {tab === "home" && <HomeView ctx={ctx} />}
          {tab === "add" && <AddView ctx={ctx} />}
          {tab === "ledger" && <LedgerView ctx={ctx} />}
          {(tab === "calendar" || tab === "consult" || tab === "settings") && (
            <Suspense fallback={<div style={{ color: T.muted, fontFamily: F.body, textAlign: "center", padding: "40px 0" }}>불러오는 중…</div>}>
              {tab === "calendar" && <CalendarView ctx={{ ...ctx, data: ctx.pdata }} />}
              {tab === "consult" && <ConsultView ctx={{ ...ctx, data: ctx.pdata }} />}
              {tab === "settings" && <SettingsView ctx={ctx} />}
            </Suspense>
          )}
        </main>
        <nav style={S.nav}>
          <NavBtn icon={HomeIcon} label="홈" active={tab === "home"} onClick={() => setTab("home")} />
          <NavBtn icon={Plus} label="기록" active={tab === "add"} onClick={() => setTab("add")} />
          <NavBtn icon={BookOpen} label="내역" active={tab === "ledger"} onClick={() => setTab("ledger")} />
          <NavBtn icon={Calendar} label="달력" active={tab === "calendar"} onClick={() => setTab("calendar")} />
          <NavBtn icon={Stethoscope} label="진단" active={tab === "consult"} onClick={() => setTab("consult")} />
          <NavBtn icon={Settings} label="설정" active={tab === "settings"} onClick={() => setTab("settings")} />
        </nav>
        {/* 자리는 늘 두고 글자만 바꾼다 — 그래야 스크린리더가 매번 읽어 준다 */}
        <div role="status" aria-live="polite" style={toast ? S.toast : { position: "fixed", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>{toast}</div>
      </div>
    </ThemeContext.Provider>
  );
}
