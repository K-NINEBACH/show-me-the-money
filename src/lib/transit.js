/*
  **대중교통 한 번 누르기**(2026-12-02, 사용자: "출퇴근 편도 2,050원 — 한 번 누르면 쌓이게, 하이패스처럼 말일에 청구",
  같은 날 "위젯에 다는 게 훨씬 편할 듯 · 위젯에 몇 번 탔는지 · 달력에 날마다 표시").

  한 달에 한 줄(linkedTransitMonth = 그 달, 날짜 = 말일)에 편도 요금을 더하고 그 카드 카드값에도 더한다 —
  홈의 '대중교통 누적 금액 입력'·카드사 합계 문자와 같은 줄이라, 합계 문자가 오면 그 금액으로 바뀐다(차액만 카드값에).
  말일 날짜라 '오늘 쓴 돈'엔 안 들어간다. 누른 날은 `rideDays`({ "YYYY-MM-DD": 횟수 })에 적어 달력에 보인다.
  요금·카드는 데이터 칸 `transitFare`·`transitCardId`(선택 칸) — 사람마다 달라 코드에 박지 않는다.
  위젯에서 누른 것은 껍데기가 시각만 모아 두고, 웹이 켜질 때 `transitLastTapMs`보다 뒤의 것만 넣는다(두 번 안 들어가게).
*/
const pad = (n) => String(n).padStart(2, "0");
export const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export function transitCardId(data, mKey) {
  const cards = data.cards || [];
  const valid = (id) => id && cards.some((c) => c.id === id);
  const row = (data.expenses || []).find((e) => e.linkedTransitMonth === mKey);
  if (valid(row?.cardId)) return row.cardId;
  if (valid(data.transitCardId)) return data.transitCardId;
  const last = (data.expenses || []).filter((e) => e.linkedTransitMonth && valid(e.cardId))
    .sort((a, b) => String(b.linkedTransitMonth).localeCompare(String(a.linkedTransitMonth)))[0];
  return last?.cardId || cards[0]?.id || null;
}

/** 한 번 탔다(dir 1) / 한 번 뺀다(dir −1). ms = 탄 시각(그 날·그 달로 적는다). 바꿀 게 없으면 null */
export function applyTransitTap(data, dir, ms = Date.now()) {
  const fare = Number(data.transitFare) || 0;
  if (!fare || !(data.cards || []).length) return null;
  const day = dayOf(ms);
  const mKey = day.slice(0, 7);
  const row = (data.expenses || []).find((e) => e.linkedTransitMonth === mKey);
  const rides = Number(row?.rides) || 0;
  if (dir < 0 && (!row || rides <= 0)) return null;
  const cardId = transitCardId(data, mKey);
  const last = new Date(Number(mKey.slice(0, 4)), Number(mKey.slice(5, 7)), 0).getDate();
  const date = `${mKey}-${pad(last)}`;
  const amt = Math.max(0, Number(row?.amount || 0) + fare * dir);
  const days = { ...(row?.rideDays || {}) };
  if (dir > 0) days[day] = (days[day] || 0) + 1;
  else {
    // 뺄 날: 오늘(그 날)에 있으면 그날, 없으면 가장 최근에 탄 날
    const k = days[day] ? day : Object.keys(days).filter((x) => days[x] > 0).sort().pop();
    if (k) { days[k] -= 1; if (!days[k]) delete days[k]; }
  }
  let expenses;
  if (row) {
    expenses = amt > 0 ? data.expenses.map((e) => (e.id === row.id ? { ...e, amount: amt, rides: rides + dir, rideDays: days, date } : e))
      : data.expenses.filter((e) => e.id !== row.id);
  } else {
    const cat = (data.categories || []).find((c) => c.name.includes("교통"))?.id || null;
    expenses = [...data.expenses, { id: "e" + ms + Math.floor(Math.random() * 1000), amount: fare, categoryId: cat, date, memo: "대중교통", isReceivable: false, settled: false,
      repaidAmount: null, paymentMethod: "card", cardId, linkedBalanceId: null, linkedTransitMonth: mKey, rides: 1, rideDays: days }];
  }
  const delta = amt - Number(row?.amount || 0);
  const cards = data.cards.map((c) => (c.id === cardId ? { ...c, bill: Math.max(0, Number(c.bill || 0) + delta) } : c));
  return { data: { ...data, expenses, cards }, rides: rides + dir, amount: amt };
}

/** 위젯에서 누른 시각들을 넣는다 — 이미 넣은 시각(transitLastTapMs 이하)은 건너뛴다 */
export function applyWidgetTaps(data, taps) {
  const lastMs = Number(data.transitLastTapMs) || 0;
  const fresh = (taps || []).map(Number).filter((t) => t > lastMs).sort((a, b) => a - b);
  if (!fresh.length) return null;
  let d = data;
  let n = 0;
  for (const t of fresh) {
    const r = applyTransitTap(d, 1, t);
    if (r) { d = r.data; n++; }
  }
  return { data: { ...d, transitLastTapMs: fresh[fresh.length - 1] }, count: n };
}

/*
  **날짜 모르는 횟수**(2026-12-02 폰 백업: rides 4 · rideDays 합 1). 첫 판(e5a52a2)은 누른 횟수만 적고 날을 안 적었다.
  rides − 날마다 합 = 날짜 모르는 횟수. 달력에서 +를 누르면 이것부터 그 날로 옮긴다(금액·카드값 그대로) — 없을 때만 새로 탄 것으로 더한다.
*/
export function unassignedRides(row) {
  if (!row) return 0;
  const sum = Object.values(row.rideDays || {}).reduce((a, b) => a + Number(b || 0), 0);
  return Math.max(0, (Number(row.rides) || 0) - sum);
}

export function assignRideDay(data, ms) {
  const day = dayOf(ms);
  const row = (data.expenses || []).find((e) => e.linkedTransitMonth === day.slice(0, 7));
  if (!unassignedRides(row)) return null;
  const days = { ...(row.rideDays || {}) };
  days[day] = (days[day] || 0) + 1;
  const expenses = data.expenses.map((e) => (e.id === row.id ? { ...e, rideDays: days } : e));
  return { data: { ...data, expenses }, rides: Number(row.rides) || 0, amount: Number(row.amount) || 0, left: unassignedRides({ ...row, rideDays: days }) };
}
