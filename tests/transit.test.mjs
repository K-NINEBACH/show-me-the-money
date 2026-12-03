import assert from "node:assert/strict";
import { applyTransitTap, applyWidgetTaps, assignRideDay, unassignedRides, foldTransitExpenses } from "../src/lib/transit.js";
const base = { transitFare: 2050, cards: [{ id: "c1", name: "현대카드", bill: 1000 }], categories: [{ id: "t", name: "교통" }], expenses: [] };
const t1 = new Date(2026, 11, 2, 8).getTime(), t2 = new Date(2026, 11, 2, 19).getTime(), t3 = new Date(2026, 11, 3, 8).getTime();
let r = applyTransitTap(base, 1, t1); let d = r.data;
assert.equal(d.expenses.length, 1); assert.equal(d.expenses[0].date, "2026-12-31"); assert.equal(d.expenses[0].amount, 2050); assert.equal(d.cards[0].bill, 3050);
d = applyTransitTap(d, 1, t2).data; d = applyTransitTap(d, 1, t3).data;
assert.equal(d.expenses[0].rides, 3); assert.deepEqual(d.expenses[0].rideDays, { "2026-12-02": 2, "2026-12-03": 1 }); assert.equal(d.cards[0].bill, 1000 + 6150);
d = applyTransitTap(d, -1, t3).data;
assert.deepEqual(d.expenses[0].rideDays, { "2026-12-02": 2 }); assert.equal(d.expenses[0].amount, 4100); assert.equal(d.cards[0].bill, 5100);
// 위젯 누름: 같은 시각을 두 번 받아도 한 번만
let w = applyWidgetTaps(d, [t3, t3 + 1000]); d = w.data; assert.equal(w.count, 2);
assert.equal(applyWidgetTaps(d, [t3, t3 + 1000]), null);
assert.equal(d.expenses[0].rides, 4);
// 요금이 없으면 아무것도 안 한다
assert.equal(applyTransitTap({ ...base, transitFare: 0 }, 1, t1), null);
// 다 빼면 줄이 사라지고 카드값이 원래대로
let e = applyTransitTap(base, 1, t1).data; e = applyTransitTap(e, -1, t1).data;
assert.equal(e.expenses.length, 0); assert.equal(e.cards[0].bill, 1000);
// 날짜 모르는 횟수(첫 판으로 누른 것) — 달력 +는 그걸 그 날로 옮기고 금액·카드값은 그대로(2026-12-02 폰: rides 4 · rideDays 합 1)
const old = { ...base, cards: [{ id: "c1", name: "현대카드", bill: 9200 }], expenses: [{ id: "x", amount: 8200, cardId: "c1", linkedTransitMonth: "2026-12", date: "2026-12-31", rides: 4, rideDays: { "2026-12-02": 1 } }] };
assert.equal(unassignedRides(old.expenses[0]), 3);
let f = assignRideDay(old, new Date(2026, 11, 1, 12).getTime()).data; f = assignRideDay(f, new Date(2026, 11, 1, 12).getTime()).data; f = assignRideDay(f, t1).data;
assert.deepEqual(f.expenses[0].rideDays, { "2026-12-01": 2, "2026-12-02": 2 }); assert.equal(f.expenses[0].amount, 8200); assert.equal(f.expenses[0].rides, 4); assert.equal(f.cards[0].bill, 9200);
assert.equal(assignRideDay(f, t1), null);   // 다 옮기면 + 는 다시 새로 탄 것
// 손으로 적은 대중교통 카드 결제(1,650원) → 그 달 한 줄로, 카드값 그대로(2026-12-03)
const man = { ...base, cards: [{ id: "c1", name: "현대카드", bill: 9850 }], expenses: [
  { id: "x", amount: 8200, cardId: "c1", categoryId: "t", linkedTransitMonth: "2026-12", date: "2026-12-31", rides: 4, rideDays: { "2026-12-01": 2, "2026-12-02": 2 } },
  { id: "m", amount: 1650, cardId: "c1", categoryId: "t", paymentMethod: "card", date: "2026-12-03" },
  { id: "a", amount: 1650, cardId: "c1", categoryId: "t", paymentMethod: "card", date: "2026-12-03", auto: true },
  { id: "n", amount: 1650, cardId: "c1", categoryId: "t", paymentMethod: "card", date: "2026-11-20" }] };
const g = foldTransitExpenses(man, "2026-12");
assert.deepEqual(g.expenses.map((e) => e.id), ["x", "a", "n"]);   // 자동 기록·지난달은 그대로
assert.equal(g.expenses[0].amount, 9850); assert.equal(g.expenses[0].rides, 5); assert.equal(g.cards[0].bill, 9850);
assert.deepEqual(g.expenses[0].rideWon, { "2026-12-01": 4100, "2026-12-02": 4100, "2026-12-03": 1650 });
assert.equal(foldTransitExpenses(g, "2026-12"), g);   // 두 번 해도 같다
const h = applyTransitTap(g, 1, new Date(2026, 11, 3, 18).getTime()).data;
assert.equal(h.expenses[0].rideWon["2026-12-03"], 3700); assert.equal(h.expenses[0].amount, 11900);
console.log("ok");
