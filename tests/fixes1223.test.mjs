// 2026-12-23 점검에서 고친 것 — 기록 번호 겹침 · 정산 입금 두 번 · '안 냄' 세기 · 혜택 안내 · 다음 날의 하루 몫
import { autoRecordPayments, ledgerBalance } from "../src/lib/auto-record.js";
import { aheadQuota, unhandledFixed, findBankDeposit, detachDeposit } from "../src/lib/data.js";
let fail = 0;
const check = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${ok ? "" : `  (기대 ${JSON.stringify(want)} / 실제 ${JSON.stringify(got)})`}`); };
const SMS = "com.samsung.android.messaging", KB = "com.kbstar.kbbank";
const base = () => ({ accounts: [{ id: "a1", name: "국민은행", initialBalance: 1000000 }, { id: "a2", name: "기업은행", initialBalance: 0 }], cards: [{ id: "c1", name: "현대카드", bill: 0 }],
  categories: [{ id: "t", name: "대중교통" }], expenses: [], balanceEntries: [], fixedExpenses: [] });

console.log("[1] 대중교통 합계와 결제가 한 묶음으로 와도 기록 번호가 다르다");
{ const r = autoRecordPayments(base(), [{ text: "현대카드 08월 버스+지하철 이용금액은 총 48,600원", pkg: SMS },
    { text: "현대카드 현대 코스트코 승인 홍*동 20,000원 일시불 09/24 20:07 가맹점가 누적500,000원", pkg: SMS },
    { text: "현대카드 현대 코스트코 승인 홍*동 9,000원 일시불 09/24 20:09 가맹점나 누적509,000원", pkg: SMS }]);
  check("기록 3건", r.next.expenses.length, 3);
  check("번호 3개 다 다름", new Set(r.next.expenses.map((e) => e.id)).size, 3); }

console.log("\n[2] 돌려받은 돈 — 은행 알림으로 이미 들어온 입금에 잇는다");
{ const d = autoRecordPayments(base(), [{ text: "입금 30,000원 홍*동님 09/24 12:00 529401-**-***231 김철수 30,000 잔액1,030,000", pkg: KB }]).next;
  const hit = findBankDeposit(d, 30000, "2026-09-18");
  check("같은 금액 입금을 찾음", !!hit?.auto, true);
  check("금액이 다르면 못 찾음", findBankDeposit(d, 31000, "2026-09-18"), null);
  check("너무 옛날 입금은 안 봄", findBankDeposit(d, 30000, "2026-09-25"), null);
  const linked = { ...d, expenses: [{ id: "e1", amount: 60000, date: "2026-09-24", reimbursementBalanceId: hit.id }] };
  check("이미 이어진 입금은 또 안 잇는다", findBankDeposit(linked, 30000, "2026-09-18"), null);
  const renamed = d.balanceEntries.map((b) => (b.id === hit.id ? { ...b, memoBefore: b.memo, memo: "코스트코 대리결제 정산" } : b));
  const off = detachDeposit(renamed, hit.id);
  check("취소해도 은행 입금은 남는다", off.length, d.balanceEntries.length);
  check("적요는 원래대로", off.find((b) => b.id === hit.id).memo, hit.memo);
  check("앱이 만든 입금은 취소하면 지운다", detachDeposit([{ id: "b9", type: "in", amount: 1 }], "b9"), []); }
{ // 거꾸로: '받은 금액 확인'을 먼저 누르고 은행 알림이 다른 통장으로 나중에 옴
  const d = { ...base(), balanceEntries: [{ id: "b1", type: "in", amount: 30000, date: "2026-09-23", memo: "코스트코 대리결제 정산", accountId: "a1" }] };
  const r = autoRecordPayments(d, [{ text: "입금 30,000원 홍*동님 09/24 12:00 잔액30,000", pkg: "com.ibk.android.ionebank" }]);
  check("새로 안 만들고 그 기록을 맞춤", r.next.balanceEntries.filter((b) => !b.isAdjustment).length, 1);
  check("진짜 들어온 통장으로 옮김", ledgerBalance(r.next.accounts, r.next.balanceEntries, "a2"), 30000);
  check("첫 통장은 원래대로", ledgerBalance(r.next.accounts, r.next.balanceEntries, "a1"), 1000000); }

console.log("\n[3] 월 마무리 — '안 냄'으로 둔 것과 카드 할부는 안 센다");
{ const f = (o) => ({ id: "f", name: "x", baseAmount: 50000, totalMonths: 0, startInstallment: 1, setupMonthKey: "2026-01", paymentMethod: "cash", paidMonths: {}, ...o });
  check("처리 안 함 1", unhandledFixed([f({})], "2026-08").length, 1);
  check("냄 0", unhandledFixed([f({ paidMonths: { "2026-08": "b1" } })], "2026-08").length, 0);
  check("안 냄 0", unhandledFixed([f({ skipMonths: { "2026-08": true } })], "2026-08").length, 0);
  check("카드 할부 0", unhandledFixed([f({ paymentMethod: "card", totalMonths: 12 })], "2026-08").length, 0); }

console.log("\n[4] 혜택 안내는 알림함에 안 남긴다 — 돈이 움직인 말이 있으면 예전대로");
{ const run = (t, pkg = "com.hyundaicard.appcard") => autoRecordPayments(base(), [{ text: t, pkg }]);
  check("할인혜택", [run("현대카드 12월 할인혜택 12,000원 받으셨어요").ignored.length, run("현대카드 12월 할인혜택 12,000원 받으셨어요").leftover.length], [1, 0]);
  check("청구할인", run("[현대카드] 이번 달 청구할인 혜택 12,000원").ignored.length, 1);
  check("할인받은 진짜 결제는 들어간다", run("현대카드 승인 홍*동 12,000원 일시불 09/24 12:00 스타벅스 할인 1,000원").registered.length, 1); }

console.log("\n[5] 말일까지 날마다의 하루 몫");
{ const q = aheadQuota(100000, "2026-12", 29, 31);
  check("30일 = 둘로 나눔 · 31일 = 그대로", q, { "2026-12-30": { per: 50000, left: 2 }, "2026-12-31": { per: 100000, left: 1 } });
  check("모자라면 0", aheadQuota(-5000, "2026-12", 30, 31), { "2026-12-31": { per: 0, left: 1 } });
  check("말일엔 비어 있음(새 달은 다시 세야 한다)", aheadQuota(100000, "2026-12", 31, 31), {}); }

console.log(fail === 0 ? "\n전부 통과" : `\n${fail}건 실패`);
process.exit(fail ? 1 : 0);
