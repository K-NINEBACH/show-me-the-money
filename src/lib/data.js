// Pure data layer: default shape, migration from older backups, and the
// money/date/fixed-expense math the screens all share. No React here.
import { PALETTE } from "./constants";
import { THEMES } from "./theme";

export const defaultData = () => ({
  theme: "dark",
  onboarded: false,
  lastSeenMonth: null,
  spendingGoal: 0,
  monthlyPay: 0,
  accounts: [{ id: "acc1", name: "통장", initialBalance: 0 }],
  cards: [{ id: "card1", name: "카드", bill: 0 }],
  categories: [
    { id: "c1", name: "식비", color: PALETTE[0] },
    { id: "c2", name: "교통", color: PALETTE[3] },
    { id: "c3", name: "쇼핑", color: PALETTE[4] },
  ],
  expenses: [],
  fixedExpenses: [],
  fixedIncomes: [],   // 매달 들어오는 고정 수입(월급 말고 — 예: 가족이 매달 넣어 주는 돈, 2026-10-03)
  balanceEntries: [],
  // 구글 결제 금액 → 정기결제 이름(2026-11-21). 새로 까는 사람은 비어 있다 — 아래 LEGACY_GOOGLE_SUBS 참고
  googleSubs: {},
});

/*
  **9,900원 유튜브 · 30,000원 클로드는 처음 쓰던 사람만의 규칙이다**(2026-11-21, 사용자: 여자친구 폰에도 깔되
  "내꺼랑 별개로 본인꺼만 적용"). 예전엔 코드에 박혀 있어서, 다른 사람 폰에서도 구글 9,900원 결제가 '유튜브 정기결제'로
  묶였다. 이제 데이터의 googleSubs 칸이다. 이 칸이 없는 저장 데이터(= 이 날 전부터 쓰던 폰, 그 폰의 옛 백업)만
  예전 두 금액을 받는다. 새로 깔면 defaultData가 빈 칸을 넣으므로 아무것도 묶이지 않는다.
*/
export const LEGACY_GOOGLE_SUBS = { 9900: "유튜브", 30000: "클로드" };

export function migrate(raw) {
  const d = { ...defaultData(), ...raw };
  /*
    카드 결제 알림을 확인 없이 바로 기록에 넣을지.
    쓰는 카드가 하나라 문구가 일정하고, 붙여넣기로 오래 써 보면서 잘못 읽는
    일이 없었다. 그래도 언제든 끌 수 있게 설정에 스위치를 둔다.
  */
  d.autoRecord = raw.autoRecord !== false;
  d.onboarded = raw.onboarded !== false;
  d.lastSeenMonth = raw.lastSeenMonth || monthKey(new Date());
  if (raw.theme === "light") d.theme = "beige";
  if (!THEMES[d.theme]) d.theme = "dark";
  if (Array.isArray(raw.cards) && raw.cards.length) {
    // installPaid({"2026-09": 낸 할부 몫} — 결제하기로 낸 이번 달 할부)와 paidAtMs(마지막으로 카드값을
    // 낸 시각 — 그 전 지출을 지우거나 고쳐도 지금 카드값을 안 흔든다), 둘 다 2026-09-13, 선택 칸이라 그대로 넘긴다.
    // earlyPay(할부를 한 달 일찍 내는 카드 — 롯데, 2026-09-15)도 선택 칸
    // paidAllMs(홈 '결제하기'로 이번 달 쓴 것까지 다 낸 시각 — 그 달엔 카드값에 기록 합 바닥을 안 깐다, 2026-10-26)도 선택 칸
    d.cards = raw.cards.map((c) => ({ bill: 0, ...c }));
  } else {
    let legacyBill = 0;
    if (raw.cardBills && typeof raw.cardBills === "object") {
      const vals = Object.values(raw.cardBills).map(Number).filter((n) => !Number.isNaN(n));
      legacyBill = (raw.cardBill || 0) + vals.reduce((a, b) => a + b, 0);
    } else {
      legacyBill = Number(raw.cardBill) || 0;
    }
    d.cards = [{ id: "card1", name: "카드", bill: legacyBill }];
  }
  if (Array.isArray(raw.accounts) && raw.accounts.length) {
    // bankSync({at, balance} — 은행 알림 잔액으로 마지막에 맞춘 시점, 2026-09-13)는 없어도 되는 칸이라 그대로 넘긴다
    // acctTail(계좌 끝자리, 2026-09-30 — 같은 은행 통장 둘을 가른다)은 없어도 되는 칸이라 그대로 넘어간다
    d.accounts = raw.accounts.map((a) => ({ initialBalance: 0, ...a }));
  } else {
    d.accounts = [{ id: "acc1", name: "통장", initialBalance: raw.account?.initialBalance || 0 }];
  }
  if (Array.isArray(raw.fixedExpenses)) {
    d.fixedExpenses = raw.fixedExpenses.map((f) => {
      const base = f.totalMonths !== undefined
        ? { overrides: {}, ...f }
        : { id: f.id, name: f.name, baseAmount: f.amount, totalMonths: 0, startInstallment: 1, setupMonthKey: monthKey(new Date()), overrides: {} };
      // skipMonths({"2026-09": true} — 그달은 그냥 안 내고 넘어감, 2026-09-19)는 없어도 되는 칸이라 그대로 넘어간다
      return { paymentMethod: "cash", cardId: null, paidMonths: {}, ...base };
    });
  }
  // cards/accounts/fixedExpenses 위에서 다 Array.isArray로 확인하는데 이 셋만 그냥
  // truthy 체크였음 — JSON 백업 붙여넣기(가져오기)로 들어오는 값이라 형식이 깨져 있어도
  // (예: categories가 배열이 아닌 문자열) 여기서 막아야 나중에 .map/.filter 하다가
  // 화면이 통째로 죽는 걸 막을 수 있음.
  d.categories = dedupeCategoryColors(Array.isArray(raw.categories) && raw.categories.length ? raw.categories : defaultData().categories);
  d.expenses = Array.isArray(raw.expenses) ? raw.expenses : [];
  // fixedIncomes: [{ id, name, amount, receivedMonths: {"2026-10": 입금 기록 id} }] — 없던 백업은 빈 목록
  d.fixedIncomes = (Array.isArray(raw.fixedIncomes) ? raw.fixedIncomes : [])
    .filter((i) => i && i.name && Number(i.amount) > 0)
    .map((i) => ({ receivedMonths: {}, ...i }));
  d.balanceEntries = (Array.isArray(raw.balanceEntries) ? raw.balanceEntries : []).map((b) => ({ accountId: d.accounts[0]?.id || "acc1", ...b }));
  d.spendingGoal = Number(raw.spendingGoal ?? raw.salary) || 0;
  /*
    월급(실수령, 2026-09-14). 홈의 큰 숫자가 '다음 달 월급 − 다음 달 고정지출 − 이번 달 카드값'이
    되면서 생겼다. spendingGoal(목표 지출액)에서 옮겨 오지 않는다 — 그 칸에 월급을 적었는지
    예산을 적었는지 알 수 없고, 틀린 값으로 채우면 큰 숫자가 조용히 틀린다. 없으면 0, 홈이 적으라고 안내한다.
  */
  d.monthlyPay = Number(raw.monthlyPay) || 0;
  d.googleSubs = raw.googleSubs && typeof raw.googleSubs === "object" && !Array.isArray(raw.googleSubs)
    ? raw.googleSubs : { ...LEGACY_GOOGLE_SUBS };
  // Old backups may still carry pinLock/trash from a previous version of the app — drop them silently.
  delete d.pinLock;
  delete d.trash;
  return autoCategorize(d);
}

/*
  **카테고리를 알아서 붙인다**(2026-11-09, 사용자: "정기적으로 결제되는 애들은 자동으로 정기결제로 셋팅해 놔. 매번 들어가서
  수정하기 힘들다"). 알림·명세서로 들어온 기록은 카테고리가 비어 있다(틀린 카테고리가 조용히 쌓이는 것보다 낫다고 비워 뒀다).
    1) 정기결제 카드반영(isCardAdjustment, 적요 정기결제) → 정기결제 카테고리. 없으면 만든다.
    2) 그 밖엔 **같은 적요(가맹점)를 예전에 무엇으로 정했는지** 따라간다 — 가장 최근에 정한 것.
  한 기록에 한 번만 해 본다(catTried). 사람이 일부러 미분류로 되돌린 걸 다시 덮지 않기 위해서다.
  바뀐 게 없으면 같은 객체를 돌려준다(저장할 때마다 부르므로). migrate와 App의 persist가 부른다.
*/
const memoKey = (m) => String(m || "").replace(/\s+/g, "").toLowerCase();

/*
  **카테고리 색은 겹치지 않게**(2026-11-23, 사용자: "카테고리에서 색상 선택하면 다른 카테고리에선 선택 못하게 해서 색상 중복 막자").
  예전엔 설정에서 더하면 `PALETTE[개수 % 8]`이라 넷째 카테고리가 '교통'과 같은 색이 됐다.
  - usedColors(cats, exceptId): 다른 카테고리가 쓰는 색(고르기 창에서 막을 것).
  - nextFreeColor(cats): 아직 안 쓴 첫 색. 16색을 다 쓰면 겹치지 않는 색을 새로 만든다(카테고리 개수 제한은 없어서).
  - dedupeCategoryColors: 이미 겹쳐 저장된 것은 **먼저 있던 카테고리가 색을 지키고** 뒤의 것만 빈 색으로 바꾼다(migrate).
*/
const colorKey = (c) => String(c || "").toLowerCase();
export function usedColors(cats, exceptId) {
  return new Set((cats || []).filter((c) => c && c.id !== exceptId).map((c) => colorKey(c.color)));
}
function hslHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, "0");
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}
export function nextFreeColor(cats, exceptId) {
  const used = usedColors(cats, exceptId);
  const free = PALETTE.find((c) => !used.has(colorKey(c)));
  if (free) return free;
  for (let i = 0; i < 720; i++) {
    const c = hslHex((i * 137.508) % 360, 42 + (i % 3) * 8, 42 + (i % 2) * 8);
    if (!used.has(colorKey(c))) return c;
  }
  return PALETTE[0];
}
export function dedupeCategoryColors(cats) {
  // 1) 색마다 처음 쓴 카테고리만 그 색을 지킨다  2) 나머지는 지킨 색 + 이미 새로 준 색을 피해 빈 색을 받는다
  const seen = new Set();
  const keep = cats.map((c) => {
    if (!c || typeof c !== "object" || !c.color || seen.has(colorKey(c.color))) return false;
    seen.add(colorKey(c.color));
    return true;
  });
  if (keep.every((k, i) => k || !cats[i] || typeof cats[i] !== "object")) return cats;
  const taken = cats.filter((c, i) => keep[i]);
  return cats.map((c, i) => {
    if (keep[i] || !c || typeof c !== "object") return c;
    const color = nextFreeColor(taken);
    taken.push({ id: `__${i}`, color });
    return { ...c, color };
  });
}
/*
  **구글 결제는 이름만으로 못 가른다**(2026-11-09, 사용자: "구글 페이먼트코리아는 휴대폰에서 구글 쪽 결제한 건 대부분 이렇게 뜬다.
  9,900원은 유튜브, 30,000원은 클로드 정기결제. 이 두 개는 이름+금액으로 정기결제로 묶어 놔. 나머지는 이름이 같아도 금액이 다르면 미분류로").
  → 구글 결제는 **이름 + 금액**이 같아야 따라가고, 아래 두 금액은 늘 정기결제(사람이 바꿔도 되돌린다 — '고정'으로 묶어 달라고 했다).
*/
const isGoogle = (m) => /구글페이먼트|googlepayment/.test(memoKey(m));
export const googleSubName = (d, e) => (isGoogle(e.memo) && (d.googleSubs || {})[Number(e.amount)]) || null;
const learnKey = (e) => (isGoogle(e.memo) ? `${memoKey(e.memo)}|${Number(e.amount)}` : memoKey(e.memo));
export function autoCategorize(d) {
  const exps = d.expenses || [];
  let cats = d.categories || [];
  let subId = cats.find((c) => /정기/.test(c.name))?.id || null;
  const googleSub = (e) => googleSubName(d, e) != null;
  const needs = (e) => (!e.catTried && !e.categoryId) || (googleSub(e) && (!subId || e.categoryId !== subId));
  if (!exps.some(needs)) return d;
  const has = (id) => cats.some((c) => c.id === id);
  // 적요(구글은 적요+금액) → 가장 최근에 정한 카테고리
  const learned = new Map();
  [...exps].filter((e) => e.categoryId && has(e.categoryId) && e.memo)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .forEach((e) => learned.set(learnKey(e), e.categoryId));
  const subCat = () => {
    if (!subId) {
      subId = "c" + Date.now();
      cats = [...cats, { id: subId, name: "정기결제", color: nextFreeColor(cats) }];
    }
    return subId;
  };
  const expenses = exps.map((e) => {
    if (googleSub(e)) return e.categoryId === subCat() ? e : { ...e, categoryId: subId, catTried: true };
    if (e.catTried || e.categoryId) return e;
    const sub = e.isCardAdjustment || /정기결제/.test(e.memo || "");
    const cat = sub ? subCat() : learned.get(learnKey(e)) || null;
    return { ...e, catTried: true, ...(cat ? { categoryId: cat } : {}) };
  });
  return { ...d, categories: cats, expenses };
}

export function autoProcessFixed(d) {
  const now = new Date();
  const curKey = monthKey(now);
  const today = now.getDate();
  let changed = false;
  const newEntries = [];
  const fixedExpenses = (d.fixedExpenses || []).map((f, idx) => {
    if ((f.paymentMethod || "cash") !== "cash") return f;
    if (!f.autoPayDay) return f;
    if (f.paidMonths && f.paidMonths[curKey]) return f;
    // '안 냄'으로 둔 달은 만들지 않는다(2026-11-16 — 내역에서 지운 주택청약 자동이체가 앱을 열 때마다 다시 생겼다)
    if (f.skipMonths && f.skipMonths[curKey]) return f;
    // 31일로 설정해둔 자동이체는 30일(또는 28/29일)짜리 달엔 today가 31에 절대 못
    // 닿아서 그 달엔 영원히 자동처리가 안 되던 버그 — payDateDay와 똑같이 그 달의
    // 마지막 날로 맞춰서 비교해야 함.
    const payDateDay = Math.min(f.autoPayDay, daysInMonthKey(curKey));
    if (today < payDateDay) return f;
    const info = fixedInfo(f, curKey);
    if (!info.active) return f;
    changed = true;
    // f.accountId가 그 사이에 삭제된 통장을 가리킬 수 있음 — 그러면 자동이체 기록이
    // 존재하지 않는 통장에 붙어서 어느 통장 잔액에도 안 잡히는 유령 데이터가 됨.
    const aid = f.accountId && d.accounts.some((a) => a.id === f.accountId) ? f.accountId : d.accounts[0]?.id;
    // 같은 날 자동이체 대상이 여러 개면 이 map 루프 안에서 한꺼번에 처리되는데, 그럼
    // Date.now()가 전부 같은 밀리초라 랜덤 접미사만으론 드물게 id가 겹칠 수 있었음 —
    // idx를 타임스탬프에 직접 더해서 이 루프 안에서는 항상 서로 다른 값이 되게 함
    // (createdTime()이 id의 숫자를 그대로 이어붙여 정렬 기준으로 쓰기 때문에, 구분자로
    // 붙이면 자릿수가 늘어나 Number.MAX_SAFE_INTEGER를 넘어 정렬이 깨질 수 있어서
    // 구분자 없이 같은 자리수를 유지하는 이 방식으로 함).
    const entryId = "b" + (Date.now() + idx) + Math.floor(Math.random() * 1000);
    newEntries.push({ id: entryId, type: "out", amount: info.amount, date: dateStrFor(curKey, payDateDay), memo: `${f.name} 자동이체`, accountId: aid, linkedFixedId: f.id, linkedFixedMonth: curKey });
    return { ...f, paidMonths: { ...(f.paidMonths || {}), [curKey]: entryId } };
  });
  if (!changed) return d;
  return { ...d, fixedExpenses, balanceEntries: [...(d.balanceEntries || []), ...newEntries] };
}


/*
  **날짜가 잘못 들어간 자동 기록을 바로잡는다**(2026-09-14).

  2026-09-10 아침, 기업은행 출금 알림("…다음납입예정일-258-******-01-011 09/10 07:16")의
  계좌번호 끝을 날짜로 읽어 851,362원이 **1월 1일로** 들어갔다. 파서는 그날 고쳤지만 이미
  들어간 기록은 그대로였다. 그래서 9월 내역에 없고, K9 할부는 '출금처리 안 함'으로 남아
  홈의 잔여금액에서 **두 번 빠졌다**(통장 잔액에서 한 번, 안 나간 고정지출로 한 번).

  자동 기록은 알림을 받자마자 만들어서 id의 숫자가 곧 만든 시각이다. 그 시각과 기록 날짜가
  60일 넘게 어긋나면 잘못 읽은 것으로 본다(알림창에 두 달 넘게 남은 알림은 없다고 봐도 된다).
  휴대폰에 남은 원래 문구(texts — 이미 받은 알림 목록)에서 같은 금액·같은 시각의 것을 찾아
  지금 파서로 다시 읽고, 못 찾으면 만든 날로 둔다. 통장 출금이면 그 달의 같은 통장·같은
  금액 고정지출이 딱 하나일 때 처리 완료로 잇는다 — 사람이 출금처리를 누른 것과 같다.
  바로잡은 건 dateRepaired로 표시하고, 몇 건인지 돌려준다(화면이 알림 문구로 알린다).
*/
export function repairMisdatedAuto(d, texts = []) {
  const localDate = (ms) => { const t = new Date(ms); t.setMinutes(t.getMinutes() - t.getTimezoneOffset()); return t.toISOString().slice(0, 10); };
  const fixDate = (item) => {
    if (!item.auto || item.isAdjustment || item.dateRepaired) return null;
    const digits = String(item.id || "").replace(/\D/g, "");
    if (digits.length !== 13) return null;
    const created = Number(digits);
    const gap = (created - new Date(`${item.date}T12:00:00`).getTime()) / 864e5;
    if (!(gap > 60 || gap < -60)) return null;
    const src = texts.find((t) => Number(parsePaymentText(String(t)).amount) === Number(item.amount) && (!item.autoTime || String(t).includes(item.autoTime)));
    const again = src ? parsePaymentText(String(src)).date : null;
    const near = again && Math.abs(created - new Date(`${again}T12:00:00`).getTime()) / 864e5 < 60;
    return near ? again : localDate(created);
  };

  let count = 0;
  let fixedExpenses = d.fixedExpenses || [];
  const first = d.accounts?.[0]?.id;
  const balanceEntries = (d.balanceEntries || []).map((b) => {
    const date = fixDate(b);
    if (!date) return b;
    count++;
    let next = { ...b, date, dateRepaired: b.date };
    const key = date.slice(0, 7);
    if (b.type === "out" && !b.linkedFixedId && !b.transferId) {
      const acct = b.accountId || first;
      const hits = fixedExpenses.filter((f) => (f.paymentMethod || "cash") !== "card" && (f.accountId || first) === acct
        && !(f.paidMonths && f.paidMonths[key]) && fixedInfo(f, key).active && Number(fixedInfo(f, key).amount) === Number(b.amount));
      if (hits.length === 1) {
        const f = hits[0];
        next = { ...next, linkedFixedId: f.id, linkedFixedMonth: key, memoBefore: b.memo, memo: `${f.name} 자동이체` };
        fixedExpenses = fixedExpenses.map((x) => (x.id === f.id ? { ...x, paidMonths: { ...(x.paidMonths || {}), [key]: b.id } } : x));
      }
    }
    return next;
  });
  const expenses = (d.expenses || []).map((e) => {
    const date = fixDate(e);
    if (!date) return e;
    count++;
    return { ...e, date, dateRepaired: e.date };
  });
  if (!count) return { data: d, count };
  return { data: { ...d, balanceEntries, expenses, fixedExpenses }, count };
}

/*
  **따로 보는 통장·카드**(2026-11-22, 여자친구 폰: 여자친구 명의 카카오뱅크 '데이트 통장'에 둘이 돈을 모아 그 통장 카드로 데이트비를 낸다
  — "이번 달 써도 되는 돈 / 데이트 통장" 이렇게 따로, 내역도 따로).
  통장·카드에 `pot: true`(설정 → 통장·카드 '따로 보기', 선택 칸이라 migrate 안 건드림). 그 통장의 입출금, 그 카드 결제, 그 통장에서 낸 현금 지출,
  그 통장·카드의 고정지출은 **내 돈 계산에서 통째로 뺀다** — 홈 숫자·카드값·달력·진단 모두. 따로 보는 통장의 잔액과 이번 달 쓴 돈은 홈에 따로 보인다.
  기록 자체는 그대로 data에 있다(알림 자동 등록·고치기는 그대로). 보기만 나눈다.
*/
export function potIds(d) {
  const acc = new Set((d.accounts || []).filter((a) => a.pot).map((a) => a.id));
  const card = new Set((d.cards || []).filter((c) => c.pot).map((c) => c.id));
  return { acc, card, any: acc.size > 0 || card.size > 0, firstAcc: (d.accounts || [])[0]?.id };
}
export function isPotBalance(b, ids) { return ids.acc.has(b.accountId || ids.firstAcc); }
export function isPotExpense(e, d, ids) {
  if ((e.paymentMethod || "cash") === "card") return ids.card.has(e.cardId);
  if (!ids.acc.size || !e.linkedBalanceId) return false;
  const b = (d.balanceEntries || []).find((x) => x.id === e.linkedBalanceId);
  return !!b && isPotBalance(b, ids);
}
export function isPotFixed(f, ids) {
  return (f.paymentMethod || "cash") === "card" ? ids.card.has(f.cardId) : ids.acc.has(f.accountId || ids.firstAcc);
}
// 내 돈만 남긴 보기 — 계산용(저장하지 않는다). 통장이 안 적힌 입출금은 원래 첫 통장으로 못 박아 두고 거른다(첫 통장이 따로 보는 통장이면 엉뚱한 통장으로 넘어가지 않게)
export function personalView(d) {
  const ids = potIds(d);
  if (!ids.any) return d;
  const pinBal = (b) => (b.accountId ? b : { ...b, accountId: ids.firstAcc });
  const pinFixed = (f) => ((f.paymentMethod || "cash") !== "card" && !f.accountId ? { ...f, accountId: ids.firstAcc } : f);
  return {
    ...d,
    accounts: (d.accounts || []).filter((a) => !a.pot),
    cards: (d.cards || []).filter((c) => !c.pot),
    balanceEntries: (d.balanceEntries || []).map(pinBal).filter((b) => !isPotBalance(b, ids)),
    expenses: (d.expenses || []).filter((e) => !isPotExpense(e, d, ids)),
    fixedExpenses: (d.fixedExpenses || []).map(pinFixed).filter((f) => !isPotFixed(f, ids)),
  };
}
// 따로 보는 통장 요약 — 통장별 잔액(통장 기록 그대로) + 이번 달 쓴 돈(그 카드 결제 + 그 통장 현금 지출)
export function potSummary(d, curKey) {
  const ids = potIds(d);
  if (!ids.any) return null;
  const accounts = (d.accounts || []).filter((a) => a.pot).map((a) => {
    const ents = (d.balanceEntries || []).filter((b) => (b.accountId || ids.firstAcc) === a.id);
    const bal = Number(a.initialBalance || 0) + ents.reduce((s, b) => s + (b.type === "in" ? 1 : -1) * Number(b.amount), 0);
    return { id: a.id, name: a.name, balance: bal, bankSync: a.bankSync };
  });
  const monthExp = (d.expenses || []).filter((e) => !e.isReceivable && String(e.date).slice(0, 7) === curKey && isPotExpense(e, d, ids));
  // 이번 달 들어온 돈(2026-11-23, 사용자: "그냥 통장 단위로 보여줘, 따로따로 하지 말고") — 보낸 사람별로 안 나누고 통장 입금 합 하나.
  // 잔액 맞춤(isAdjustment)은 거래가 아니라 뺀다.
  const monthIn = (d.balanceEntries || []).filter((b) => b.type === "in" && !b.isAdjustment && String(b.date).slice(0, 7) === curKey && isPotBalance(b, ids));
  return {
    inSum: monthIn.reduce((s, b) => s + Number(b.amount || 0), 0), inCount: monthIn.length,
    accounts, cards: (d.cards || []).filter((c) => c.pot).map((c) => ({ id: c.id, name: c.name })),
    balance: accounts.reduce((s, a) => s + a.balance, 0),
    spent: monthExp.reduce((s, e) => s + netAmount(e), 0), count: monthExp.length,
  };
}

/*
  **이 달(cycleKey) 몫의 월급 입금을 찾는다**(2026-09-14).

  사용자의 월급은 말일~다음 달 3일 사이에 들어오고, 그 돈으로 다음 달을 산다(그 달 카드값과
  고정지출). 그래서 9월 몫 월급 = 9월 25일~10월 5일 사이에 들어온 월급이다.
  월급으로 보는 입금: 적요에 '급여·월급·상여'가 있거나, 적어 둔 월급(pay)과 ±30% 안.
  잔액 맞춤·통장끼리 이체는 뺀다. 여럿이면 가장 큰 것. 없으면 null — 그땐 적어 둔 월급을 쓴다.
  **20일부터 본다**(2026-11-22, 여자친구 폰: 월급날이 25일이라 주말·공휴일이면 23~24일에 먼저 들어온다 — 12/25 성탄절이면 12/24).
  예전엔 25일부터라 그런 달은 월급을 못 알아봤다.
*/
export function findPayDeposit(entries, pay, cycleKey) {
  const from = `${cycleKey}-20`;
  const to = `${monthKeyOffset(cycleKey, 1)}-05`;
  const hits = (entries || []).filter((b) => b.type === "in" && !b.isAdjustment && !b.transferId
    && b.date >= from && b.date <= to
    && (/급여|월급|상여/.test(String(b.memo || "")) || (pay > 0 && Math.abs(Number(b.amount) - pay) <= pay * 0.3)));
  if (!hits.length) return null;
  return hits.reduce((a, b) => (Number(b.amount) > Number(a.amount) ? b : a));
}

export function fmtWon(n) { return Math.round(n).toLocaleString("ko-KR") + "원"; }

/*
  **내가 실제로 부담한 금액.**

  대리결제처럼 나중에 돌려받은 몫(reimbursedAmount)은 내 소비가 아니다.
  기록에 남는 amount는 카드사에 실제로 청구된 액수라 그대로 두고,
  **합계를 낼 때만** 돌려받은 만큼을 뺀다.

  이걸 안 쓰고 amount를 그냥 더하면 남의 몫까지 내가 쓴 것으로 잡힌다 —
  코스트코에서 566,020원을 긁고 494,160원을 받았는데도 566,020원을 쓴
  사람으로 세는 식이다. 과소비를 막으려고 만든 앱이 반대로 겁을 준다.

  reimbursedAmount는 예전부터 저장은 되고 있었지만 **어느 합계도 이 값을
  읽지 않았다**(2026-09-08에 발견). 홈 게이지·달력·내역이 전부 그랬다.
*/
export function netAmount(e) {
  return Number(e.amount) - Number(e.reimbursedAmount || 0);
}
export function createdTime(item) {
  const digits = String(item?.id || "").replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

/*
  문구에서 날짜(월/일)를 찾는다.

  **계좌번호를 날짜로 읽는 사고가 있었다.** 기업은행 출금 알림이 이렇게 온다 —
  "[출금] 851,362원 원리금-3200031 다음납입예정일-258-******-01-011 09/10 07:16".
  예전 정규식은 아무 데나 있는 "숫자-숫자"를 잡아서 계좌번호 끝의 "01-011"을
  1월 1일로 읽었다. 진짜 날짜(09/10)는 그 뒤에 있는데 못 봤다. 그러면 그 지출이
  **이번 달에서 통째로 사라진다.**

  두 가지로 막는다.
    · 앞뒤가 다른 숫자나 구분기호에 붙어 있으면 날짜로 안 본다. 계좌번호 조각은
      늘 다른 숫자에 붙어 있어서 여기서 걸러진다.
    · 뒤에 시각(07:16)이 따라오는 것을 먼저 고른다. 거래 시각은 대개 거래
      날짜 바로 뒤에 붙고, '다음납입예정일' 같은 남의 날짜에는 안 붙는다.
*/
function findDatePart(text) {
  const re = /(?:^|[^\d\-/.:])(\d{1,2})[/.\-](\d{1,2})(?![\d\-/.])/g;
  const found = [];
  let hit;
  while ((hit = re.exec(text)) !== null) {
    const rest = text.slice(hit.index + hit[0].length);
    found.push({
      m: Number(hit[1]),
      d: Number(hit[2]),
      raw: `${hit[1]}${hit[0].includes("/") ? "/" : hit[0].includes(".") ? "." : "-"}${hit[2]}`,
      timed: /^\s*\d{1,2}:\d{2}/.test(rest),
    });
  }
  if (found.length === 0) return null;
  return found.find((f) => f.timed) || found[0];
}

/*
  **해외 결제는 외화로 온다**(2026-10-01, "[현대카드] 해외승인 … USD 25.00 GoogleDigitalInc." — 구글 개발자 등록비).
  '원'이 없어서 금액을 못 읽고 통째로 빠졌다. 원화는 카드사가 매입할 때(며칠 뒤) 정해지므로 **그날 환율로 짐작**한다
  — 해외 이용 수수료(브랜드 1% 안팎 + 해외서비스)를 감안해 1.2%를 얹는다. 정확한 금액은 카드 앱 숫자로 맞출 때 맞는다.
  환율은 앱이 하루 한 번 받아 setFxRates로 넣는다(못 받으면 아래 값).
*/
const FX = { USD: 1356, EUR: 1538, JPY: 8.62, CNY: 190, GBP: 1830 };
export function setFxRates(rates) {
  for (const k of Object.keys(FX)) if (Number(rates?.[k]) > 0) FX[k] = Number(rates[k]);
}
const FX_RE = /(?:^|[^A-Za-z])(USD|US\$|EUR|JPY|CNY|GBP)\s*(\d[\d,]*(?:\.\d+)?)/;
export function fxAmountOf(text) {
  const m = String(text || "").match(FX_RE);
  if (!m) return null;
  const cur = m[1] === "US$" ? "USD" : m[1];
  const amt = Number(m[2].replace(/,/g, ""));
  if (!(amt > 0)) return null;
  return { cur, amt, krw: Math.round(amt * FX[cur] * 1.012) };
}

export function parsePaymentText(text) {
  /*
    **한 자리·두 자리 금액도 금액이다**(2026-09-24, 사용자: "이건 왜 자동등록이 안 돼?").
    예전엔 세 자리 이상(`{3,}`)만 봐서 KB "입금 1원 … SKT119 전자금융입금 1 잔액700,417"이
    금액을 못 읽은 알림으로 알림함에 남았다. 본인 확인용 1원 입금도 통장 잔액은 바꾼다.
    앞에 숫자·쉼표가 붙은 걸 잘라 먹지 않게(누적1,705,556원 속의 '556원') 숫자 경계를 본다.
  */
  const amountMatch = text.match(/(?<![\d,])(\d[\d,]*)\s*원/);
  const fx = amountMatch ? null : fxAmountOf(text);
  const amount = amountMatch ? amountMatch[1].replace(/,/g, "") : fx ? String(fx.krw) : "";

  let type = "unknown";
  if (/입금|입금액|이체입금/.test(text)) type = "in";
  else if (/승인|출금|결제|이체출금/.test(text)) type = "out";

  const dateMatch = findDatePart(text);
  let date = null;
  if (dateMatch) {
    const m = dateMatch.m;
    const d = dateMatch.d;
    const now = new Date();
    /*
      **달력에 실제로 있는 날일 때만 쓴다.**

      정규식이 날짜가 아닌 것도 잡는다 — "19.99" 같은 게 걸리면 "2026-19-99"라는
      날짜가 만들어지고, 그러면 그 기록은 어느 달 목록에도 안 잡혀서 **조용히
      사라진다.** 삭제된 것도 아니라 찾을 방법도 없다. 말이 안 되면 날짜를 안 쓰고
      비워 둔다 — 부르는 쪽이 오늘로 채운다.
    */
    const probe = new Date(now.getFullYear(), m - 1, d);
    const real = m >= 1 && m <= 12 && d >= 1 && probe.getMonth() === m - 1 && probe.getDate() === d;
    if (real) {
      /*
        **결제 알림은 이미 일어난 일이라 미래일 수 없다.**

        문자에는 연도가 없어서 올해로 읽는데, 12월 31일 문자를 1월 1일에 받으면
        올해 12월이 되어 1년 뒤로 밀린다. 그러면 이번 달 합계에서 통째로 빠진다.
        앞선 날짜는 작년으로 본다(시차·전송 지연을 감안해 일주일까지는 봐줌).
      */
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const year = probe.getTime() > midnight.getTime() + 7 * 86400000
        ? now.getFullYear() - 1
        : now.getFullYear();
      // 작년으로 되돌린 뒤에도 있는 날인지 다시 본다 — 윤년 2/29가 작년엔 없을 수 있다
      const back = new Date(year, m - 1, d);
      if (back.getMonth() === m - 1 && back.getDate() === d) {
        date = `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      }
    }
  }

  const noise = /^(승인|해외승인|일시불|할부|원|입금|출금|결제|잔액|카드|Web발신|체크카드|신용카드|누적|사용|금액|매출|취소|이체|USD|US\$|EUR|JPY|CNY|GBP)$/;
  const tokens = text.split(/[\s\[\]()]+/).filter(Boolean);
  const candidates = tokens.filter((t) => {
    if (noise.test(t)) return false;
    if (/누적/.test(t)) return false;
    if (/\*/.test(t)) return false;
    if (/^[\d,]+원?$/.test(t)) return false;
    if (/^\d{1,2}[:.]\d{2}(:\d{2})?$/.test(t)) return false;
    if (/^\d{1,2}[/.\-]\d{1,2}$/.test(t)) return false;
    if (/^\d+$/.test(t)) return false;
    if (/카드|은행|증권|Web발신/.test(t)) return false;
    return /[가-힣a-zA-Z]/.test(t);
  });
  let merchant = "";
  if (candidates.length) {
    if (dateMatch) {
      const dateIdx = text.indexOf(dateMatch.raw);
      const afterDate = candidates.filter((c) => text.indexOf(c) > dateIdx);
      merchant = afterDate.length ? afterDate[0] : candidates[candidates.length - 1];
    } else {
      merchant = candidates[candidates.length - 1];
    }
  }

  // 외화 결제는 가맹점 옆에 원래 금액을 남긴다 — 원화는 짐작이라 나중에 카드 앱과 대조할 수 있게
  if (fx) merchant = `${merchant || "해외 결제"} (${fx.cur} ${fx.amt} · 환율 짐작)`;
  return { amount, type, date, merchant };
}
export function todayISO() { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
export function monthKey(ref = new Date()) { return `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, "0")}`; }
export function monthLabel(key) { const [y, m] = key.split("-").map(Number); return `${y}년 ${m}월`; }
export function daysInMonthKey(key) { const [y, m] = key.split("-").map(Number); return new Date(y, m, 0).getDate(); }
export function dateStrFor(key, day) { const [y, m] = key.split("-").map(Number); return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`; }
export function monthKeyOffset(key, offset) { const [y, m] = key.split("-").map(Number); const d = new Date(y, m - 1 + offset, 1); return monthKey(d); }
export function firstWeekday(key) { const [y, m] = key.split("-").map(Number); return new Date(y, m - 1, 1).getDay(); }
export function monthsBetweenKeys(aKey, bKey) { const [ay, am] = aKey.split("-").map(Number); const [by, bm] = bKey.split("-").map(Number); return (by - ay) * 12 + (bm - am); }

/*
  **매달 N일짜리 날의 다음 차례와 며칠 남았는지**(2026-09-17). 카드 결제일·고정지출 자동이체일을
  "10/12 · 23일 뒤"로 보여 주는 데 쓴다. 그 달에 N일이 없으면(2월 31일) 말일로 당긴다 —
  은행·카드사가 그렇게 처리한다. 오늘이 그날이면 0일(오늘).
*/
export function nextDayOfMonth(day, today = new Date()) {
  const d = Number(day);
  if (!(d >= 1 && d <= 31)) return null;
  const at = (y, m) => new Date(y, m, Math.min(d, new Date(y, m + 1, 0).getDate()));
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let when = at(t0.getFullYear(), t0.getMonth());
  if (when < t0) when = at(t0.getFullYear(), t0.getMonth() + 1);
  return { when, label: `${when.getMonth() + 1}/${when.getDate()}`, days: Math.round((when - t0) / 86400000) };
}

/*
  **고정지출 금액이 중간에 바뀌면 '이번 달부터 계속'**(2026-11-21, 여자친구 질문: "중간에 금액 변동되면 삭제하고 등록해야 하는지?").
  예전엔 연필이 이번 달(overrides[이번 달])만 바꿔서, 계속 바뀐 금액이면 지우고 다시 만들어야 했다(그러면 처리 기록·할부 회차가 끊긴다).
  기본 금액(baseAmount)을 새 금액으로 바꾸되, **지난달까지는 예전 금액으로 못 박는다**(overrides에 적음) — 안 그러면 지난 달
  계산·기록이 새 금액으로 바뀐다. 이번 달과 그 뒤에 따로 적어 둔 금액은 지운다(새 금액이 이긴다).
*/
export function changeFixedAmountFrom(f, fromKey, n) {
  const overrides = {};
  const start = f.setupMonthKey && f.setupMonthKey < fromKey ? f.setupMonthKey : fromKey;
  for (let k = start; k < fromKey; k = monthKeyOffset(k, 1)) overrides[k] = f.overrides?.[k] ?? f.baseAmount;
  return { ...f, baseAmount: n, overrides };
}

export function fixedInfo(f, curKey) {
  const amt = f.overrides && f.overrides[curKey] != null ? f.overrides[curKey] : f.baseAmount;
  if (!f.totalMonths || f.totalMonths <= 0) return { active: true, label: null, amount: amt, installment: null, isLast: false };
  const elapsed = monthsBetweenKeys(f.setupMonthKey, curKey);
  const cur = f.startInstallment + elapsed;
  if (cur > f.totalMonths || cur < 1) return { active: false, label: null, amount: 0, installment: cur, isLast: false };
  // 할부 마지막 회차 여부 — "이번 달이 마지막이라 다음 달부턴 안 나간다"는 걸 화면에서
  // 바로 알 수 있게(PROJECT.md PENDING "할부 종료 알림").
  return { active: true, label: `${cur}/${f.totalMonths}개월`, amount: amt, installment: cur, isLast: cur === f.totalMonths };
}

/*
  **말일까지 날마다의 하루 몫**(2026-12-23, 껍데기 1.18). 위젯과 아침 8시 알림은 앱을 **연 때의** 요약을 쓴다. 그래서 다음 날 아침 알림이
  어제 기준 하루 몫(어제 쓴 돈을 되돌려 놓고 어제부터 센 날수로 나눈 값)을 "오늘은 N원까지"라고 알렸다. 숫자는 웹이 낸다는 원칙대로,
  앞으로 올 날의 몫을 여기서 미리 내서 넘기고 껍데기는 그날 것을 고르기만 한다. 달이 바뀌면 다시 세야 하므로 이번 달 말일까지만.
*/
export function aheadQuota(canSpend, curKey, today, days) {
  const out = {};
  for (let d = today + 1; d <= days; d++) {
    const left = days - d + 1;
    out[dateStrFor(curKey, d)] = { per: Math.floor(Math.max(0, canSpend) / left), left };
  }
  return out;
}

/*
  **그 달에 아직 처리 안 된 고정지출**(월 마무리 화면). '안 냄'으로 건너뛴 달(skipMonths)은 사람이 정한 것이라 세지 않는다 —
  2026-12-23까지 그것까지 "출금처리 안 된 고정지출 N건"으로 세었다. 카드 할부는 처리 단추가 없다(카드값에 저절로 들어간다).
*/
export function unhandledFixed(fixedExpenses, key) {
  return (fixedExpenses || []).filter((f) => {
    const cardInstallment = (f.paymentMethod || "cash") === "card" && f.totalMonths > 0;
    return fixedInfo(f, key).active && !cardInstallment && !(f.paidMonths && f.paidMonths[key]) && !(f.skipMonths && f.skipMonths[key]);
  });
}

/*
  **은행 알림으로 이미 들어온 입금 찾기**(2026-12-23). 대신 내준 돈을 돌려받고 '받은 금액 확인'을 누르면 앱이 입금을 하나 적는다. 그런데
  그 입금은 대개 은행 알림으로 **먼저 들어와 있다** — 하나 더 만들어서 통장이 두 번 늘었다(다음 은행 알림이 올 때까지 '더 써도 되는 돈'이
  그만큼 부풀었다). 출금처리·현금 지출은 예전부터 이렇게 잇는데 정산만 빠져 있었다.
  같은 금액 · 자동으로 들어온 입금 · 아직 아무 데도 안 이어진 것 중 가장 최근 것. since보다 앞선 것은 남의 입금일 수 있어 안 본다.
*/
export function findBankDeposit(d, amount, since) {
  const used = new Set();
  (d.expenses || []).forEach((e) => [e.reimbursementBalanceId, e.settlementBalanceId, e.linkedBalanceId].forEach((id) => id && used.add(id)));
  (d.fixedIncomes || []).forEach((i) => Object.values(i.receivedMonths || {}).forEach((id) => used.add(id)));
  return (d.balanceEntries || [])
    .filter((b) => b.type === "in" && b.auto && !b.isAdjustment && !b.transferId && !used.has(b.id)
      && Number(b.amount) === Number(amount) && (!since || b.date >= since))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0] || null;
}
/* 이어 둔 입금을 뗀다 — 앱이 만든 것은 지우고, 은행 알림으로 들어온 것은 적요만 되돌리고 남긴다(은행이 알려 준 돈은 없던 일이 안 된다) */
export function detachDeposit(entries, id) {
  return (entries || []).flatMap((b) => {
    if (b.id !== id) return [b];
    if (!b.auto) return [];
    const { memoBefore, ...rest } = b;
    return [{ ...rest, memo: memoBefore ?? b.memo }];
  });
}

export const FIXED_SORTS = [
  { key: "amountDesc", label: "금액 높은순" },
  { key: "amountAsc", label: "금액 낮은순" },
  { key: "installment", label: "할부 우선" },
  { key: "card", label: "카드우선" },
  { key: "cash", label: "통장우선" },
];
export function sortFixedList(list, sortKey) {
  const arr = [...list];
  const byAmountDesc = (a, b) => Number(b.info.amount) - Number(a.info.amount);
  if (sortKey === "amountDesc") arr.sort(byAmountDesc);
  else if (sortKey === "amountAsc") arr.sort((a, b) => Number(a.info.amount) - Number(b.info.amount));
  else if (sortKey === "installment") arr.sort((a, b) => ((a.totalMonths > 0 ? 0 : 1) - (b.totalMonths > 0 ? 0 : 1)) || byAmountDesc(a, b));
  else if (sortKey === "card") arr.sort((a, b) => (((a.paymentMethod || "cash") === "card" ? 0 : 1) - ((b.paymentMethod || "cash") === "card" ? 0 : 1)) || byAmountDesc(a, b));
  else if (sortKey === "cash") arr.sort((a, b) => (((a.paymentMethod || "cash") === "cash" ? 0 : 1) - ((b.paymentMethod || "cash") === "cash" ? 0 : 1)) || byAmountDesc(a, b));
  return arr;
}

/*
  **안 낸 카드값의 바닥 — 이번 달 그 카드 기록 합**(2026-10-26, App.jsx cardTotals에서 쓴다).
  bill은 길이 여럿인 누적 칸이라 새도 조용하다(10월: 기록은 카드 앱과 103원 차이, bill은 128,437원 적었다).
  안 낸 카드값엔 적어도 이번 달 그 카드로 쓴 돈이 다 들어 있어야 하므로 기록 합(monthUse)보다 작으면 기록 합으로 센다.
  예외 — 이번 달 쓴 것을 이미 낸 경우: 홈 '결제하기'로 다 냈거나(paidAllMs가 이번 달), 결제일 이틀 뒤부터 결제 확인이
  왔으면(paidLog — 이번 달 쓴 것을 미리 일부 낸 것; 결제일을 모르면 이번 달 아무 결제든) 바닥을 안 깐다.
*/
/*
  **지난달 기록도 바닥에 넣는다 — 지난달 카드값을 아직 안 냈으면**(2026-12-02, 사용자: "11월에서 12월로 넘어오면 카드값·고정지출이
  다 선반영돼야지, 11월 잔금 치렀는데 이번 달 쓸 돈이 확 줄면 어떡해"). 달이 바뀌면 바닥이 새 달 기록만 봐서, bill이 11월 기록보다
  적게 새 있던 만큼(약 15만 원)이 1일부터 숫자에서 빠졌다가 실제로 낼 때 한꺼번에 줄었다. 이번 달에 그 카드 결제 확인·결제하기·
  카드 앱 맞추기가 아직 없고 결제일 +2일 전이면 바닥 = 지난달 기록 + 이번 달 기록. 한 달 일찍 내는 카드(롯데)는 지난달에 이미 냈다.
*/
export function effectiveBill(card, monthUse, curKey, prevUse = 0, dayNow = new Date().getDate()) {
  const inThisMonth = (ms) => { const t = Number(ms || 0); if (!t) return null; const d = new Date(t); return monthKey(d) === curKey ? d.getDate() : null; };
  const lateCut = Number(card.payDay) >= 1 ? Number(card.payDay) + 2 : 0;
  const paidThisMonth = inThisMonth(card.paidAllMs) != null
    || (card.paidLog || []).some((p) => { const day = inThisMonth(p.at); return day != null && day > lateCut; });
  const billRaw = Number(card.bill || 0);
  if (paidThisMonth) return billRaw;
  const prevOpen = !card.earlyPay && Number(prevUse) > 0
    && inThisMonth(card.paidAllMs) == null && inThisMonth(card.syncedAtMs) == null
    && !(card.paidLog || []).some((p) => inThisMonth(p.at) != null)
    && !(lateCut && dayNow > lateCut);
  return Math.max(billRaw, Number(monthUse || 0) + (prevOpen ? Number(prevUse) : 0));
}
