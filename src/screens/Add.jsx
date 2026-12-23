// Record tab: log an expense (card/cash/installment), or manage a fixed
// expense (subscriptions, installments) via InstallmentForm.
import { useState, useEffect, useRef } from "react";
import { CreditCard, Wallet, Repeat, ClipboardPaste, Check, Pencil, X } from "lucide-react";
import { useTheme, F, inputSty, primaryBtn } from "../lib/theme";
import { fmtWon, todayISO, parsePaymentText, sortFixedList, fixedInfo, createdTime, changeFixedAmountFrom, usedColors, nextFreeColor } from "../lib/data";
import { PaymentInbox } from "../components/payment-inbox";
import { Field, MoneyInput, QuickAmountButtons, FixedSortTabs, CategoryColorPicker } from "../components/common";

// 매번 카드부터, 첫 카테고리부터 다시 고르는 게 기록 속도를 제일 깎아먹는 부분이었음
// (PROJECT.md PENDING에 있던 "기록 속도 개선"). 데이터 구조를 새로 만들 필요 없이,
// 최근에 실제로 뭘 눌렀는지를 expenses[]에서 거꾸로 찾아서 그걸 기본값으로 씀 —
// 진짜 처음 쓰는 사람껜 지금처럼 첫 번째 항목이 기본값.
function findRecentDefaults(data) {
  const recent = [...data.expenses].filter((e) => !e.isReceivable && !e.isCardAdjustment).sort((a, b) => createdTime(b) - createdTime(a));
  const lastAny = recent[0];
  const lastCard = recent.find((e) => (e.paymentMethod || "cash") === "card");
  const lastCash = recent.find((e) => (e.paymentMethod || "cash") === "cash");
  const lastCashAccountId = lastCash?.linkedBalanceId ? (data.balanceEntries || []).find((b) => b.id === lastCash.linkedBalanceId)?.accountId : null;
  // 최근에 쓴 카드/카테고리가 그 사이에 설정에서 삭제됐을 수 있음 — 그대로 기본값으로
  // 주면 셀렉트가 존재하지 않는 값을 가리키다가, 안 건드리고 기록하면 카드값에 실제로는
  // 안 잡히는데 기록됐다고만 뜨는 조용한 실패로 이어짐(내역 수정에서 겪은 것과 동일).
  const cardStillExists = lastCard?.cardId && data.cards.some((c) => c.id === lastCard.cardId);
  const categoryStillExists = lastAny?.categoryId && data.categories.some((c) => c.id === lastAny.categoryId);
  return {
    // 카드가 하나도 없는데(온보딩에서 "안 써요" 선택) 기본값이 "card"면 아래 카드
    // 탭 자체를 안 보여줄 거라 갈 곳 없는 상태로 시작하게 됨 — 그럴 땐 현금부터 시작.
    payMethod: lastAny ? (lastAny.paymentMethod || "cash") : (data.cards?.length ? "card" : "cash"),
    categoryId: categoryStillExists ? lastAny.categoryId : data.categories[0]?.id || "",
    cardId: cardStillExists ? lastCard.cardId : data.cards?.[0]?.id || "",
    accountId: lastCashAccountId || data.accounts?.[0]?.id || "",
  };
}

// InstallmentForm(할부·고정지출 등록)도 같은 이유로 매번 첫 카드/첫 통장부터 다시
// 고르게 하지 말고, 가장 최근에 등록한 고정지출이 썼던 카드/통장을 기본값으로 줌.
function findRecentFixedDefaults(data) {
  const recent = [...(data.fixedExpenses || [])].sort((a, b) => createdTime(b) - createdTime(a));
  const lastCardFixed = recent.find((f) => (f.paymentMethod || "cash") === "card");
  const lastCashFixed = recent.find((f) => (f.paymentMethod || "cash") === "cash");
  const cardStillExists = lastCardFixed?.cardId && data.cards.some((c) => c.id === lastCardFixed.cardId);
  const accountStillExists = lastCashFixed?.accountId && data.accounts.some((a) => a.id === lastCashFixed.accountId);
  return {
    cardId: cardStillExists ? lastCardFixed.cardId : data.cards?.[0]?.id || "",
    accountId: accountStillExists ? lastCashFixed.accountId : data.accounts?.[0]?.id || "",
  };
}

export function AddView({ ctx }) {
  const T = useTheme();
  const { data, persist, showToast, curKey } = ctx;
  const [defaults] = useState(() => findRecentDefaults(data));
  const [payMethod, setPayMethod] = useState(defaults.payMethod); // card | cash | installment
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState(defaults.categoryId);
  const [date, setDate] = useState(todayISO());
  // 이 탭을 켜 둔 채 하루가 지나면 날짜 칸도 오늘로 넘긴다(2026-12-23) — 어제 날짜로 들어갔다. 사람이 고른 다른 날짜는 그대로
  const dayRef = useRef(ctx.todayStr);
  useEffect(() => {
    const was = dayRef.current;
    if (was === ctx.todayStr) return;
    dayRef.current = ctx.todayStr;
    setDate((d) => (d === was ? ctx.todayStr : d));
  }, [ctx.todayStr]);
  const [memo, setMemo] = useState("");
  const [cardId, setCardId] = useState(defaults.cardId);
  const [accountId, setAccountId] = useState(defaults.accountId);
  const [newCatMode, setNewCatMode] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState(() => nextFreeColor(data.categories));
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [instMonths, setInstMonths] = useState(""); // 카드 할부 개월(비우면 일시불)

  /*
    공유·자동화로 넘어온 문자가 있으면 열자마자 읽어서 채운다.
    **등록까지 자동으로 하지는 않는다** — 문자 형식은 카드사마다 다르고,
    금액이나 가맹점을 잘못 읽었을 때 조용히 기록으로 남으면 나중에
    어느 줄이 틀렸는지 찾을 수가 없다. 사람이 한 번 보고 누른다.
  */
  useEffect(() => {
    if (!ctx.pendingText) return;
    const r = parsePaymentText(ctx.pendingText);
    if (r.amount) setAmount(r.amount);
    if (r.merchant) setMemo(r.merchant);
    if (r.date) setDate(r.date);
    ctx.clearPendingText();
    showToast(
      r.amount
        ? "문자에서 읽어왔어요 · 확인하고 등록하세요"
        : "금액을 못 찾았어요 · 직접 입력해주세요",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.pendingText]);

  /* 문자 한 건을 폼에 올린다 — 붙여넣기·공유·알림이 전부 이 길을 쓴다 */
  const fillFrom = (text) => {
    const r = parsePaymentText(text || "");
    if (r.amount) setAmount(r.amount);
    if (r.merchant) setMemo(r.merchant);
    if (r.date) setDate(r.date);
    showToast(r.amount ? "읽어왔어요 · 확인하고 등록하세요" : "금액을 못 찾았어요 · 직접 입력해주세요");
  };

  const applyParse = () => {
    if (!pasteText.trim()) return showToast("문자 내용을 붙여넣어주세요");
    const r = parsePaymentText(pasteText);
    if (!r.amount) { showToast("금액을 못 찾았어요, 직접 입력해주세요"); }
    else setAmount(r.amount);
    if (r.merchant) setMemo(r.merchant);
    if (r.date) setDate(r.date);
    setPasteText("");
    setShowPaste(false);
    showToast(r.amount ? "문자에서 읽어왔어요 · 확인하고 등록하세요" : "일부만 읽어왔어요 · 확인해주세요");
  };


  const addCategory = () => {
    if (!newCatName.trim()) return;
    // 고른 색이 그새 다른 카테고리 것이 됐으면(또는 16색을 다 썼으면) 빈 색으로
    const color = usedColors(data.categories).has(String(newCatColor).toLowerCase()) ? nextFreeColor(data.categories) : newCatColor;
    const cat = { id: "c" + Date.now(), name: newCatName.trim(), color };
    const categories = [...data.categories, cat];
    persist({ ...data, categories });
    setCategoryId(cat.id); setNewCatName(""); setNewCatMode(false); setNewCatColor(nextFreeColor(categories));
  };

  // 대신 내준 돈(대리결제)도 그냥 평범한 지출로 기록하면 됨 — 카드/현금 그대로 반영되고,
  // 나중에 실제로 돈을 돌려받으면 내역에서 그 지출을 눌러 "정산받음"으로 표시하면 됨
  // (2026-08-21 변경: 입력 시점에 미리 "대리결제" 체크할 필요 없어짐).
  const submit = () => {
    const n = Number(amount);
    if (!n || n <= 0) return showToast("금액을 입력해주세요");
    if (!categoryId) return showToast("카테고리를 선택해주세요");
    if (payMethod === "card" && !cardId) return showToast("설정에서 카드를 먼저 등록해주세요");
    if (payMethod === "cash" && !accountId) return showToast("설정에서 통장을 먼저 등록해주세요");
    const catName = data.categories.find((c) => c.id === categoryId)?.name || "지출";

    /*
      **카드 할부로 적으면 할부 기간 동안 고정지출로 나간다**(2026-11-21, 사용자: "카드 할부로 입력하면 알아서
      할부기간동안은 고정지출로"). 알림 자동 등록(auto-record의 할부 결제)과 같은 모양 — 월 금액 = 총액 ÷ 개월,
      나머지는 첫 달, 첫 회차는 결제한 달. 카드값(bill)에는 안 더한다(할부 몫으로 매달 들어간다 — 더하면 두 번).
      알림으로 같은 할부가 이미 들어와 있으면 새로 안 만들고 카테고리만 붙인다.
    */
    const months = payMethod === "card" ? Number(instMonths) || 0 : 0;
    if (months >= 2) {
      if (months > 60) return showToast("할부는 60개월까지예요");
      const eKey = date.slice(0, 7);
      const dupInst = (data.fixedExpenses || []).find((f) => f.cardId === cardId && f.setupMonthKey === eKey && Number(f.purchaseAmount) === n);
      if (dupInst) {
        persist({ ...data, fixedExpenses: data.fixedExpenses.map((f) => (f.id === dupInst.id ? { ...f, categoryId, ...(memo.trim() ? { name: memo.trim() + " 할부" } : {}) } : f)) });
        setAmount(""); setMemo(""); setInstMonths("");
        return showToast("알림으로 들어온 할부에 카테고리를 붙였어요");
      }
      const monthly = Math.floor(n / months);
      const first = n - monthly * (months - 1);
      const inst = {
        id: "f" + Date.now(), name: `${memo.trim() || catName} 할부`, baseAmount: monthly, totalMonths: months, startInstallment: 1,
        setupMonthKey: eKey, overrides: first !== monthly ? { [eKey]: first } : {}, paymentMethod: "card", cardId, accountId: null,
        paidMonths: {}, autoPayDay: null, categoryId, purchaseAmount: n, purchaseDate: date,
      };
      persist({ ...data, fixedExpenses: [...(data.fixedExpenses || []), inst] });
      setAmount(""); setMemo(""); setInstMonths("");
      return showToast(`${months}개월 할부로 등록했어요 · 매달 ${fmtWon(monthly)}씩 고정지출로 나가요`);
    }

    /*
      **알림으로 이미 들어온 결제를 손으로 또 적는 걸 막는다**(2026-09-11).

      결제 알림이 자동으로 기록되는데, 습관대로 기록 탭에서 또 적으면 같은 결제가 두 번
      잡힌다. 자동 기록은 카테고리가 비어 있으니 사람이 원하는 건 대개 거기에 카테고리를
      붙이는 것이다. 그래서 '확인'이 새로 만들지 않고 붙이는 쪽이다 — 무심코 확인을 눌러도
      두 번 잡히지 않는다.
    */
    if (payMethod === "card") {
      const dup = data.expenses.find((e) => e.auto && (e.paymentMethod || "cash") === "card" && e.cardId === cardId
        && Number(e.amount) === n && e.date === date);
      if (dup && window.confirm(`같은 날 ${fmtWon(n)} 카드 결제가 알림으로 이미 기록돼 있어요${dup.memo ? ` (${dup.memo})` : ""}.\n\n확인 — 그 기록에 이 카테고리·메모를 붙여요\n취소 — 하나 더 새로 적어요`)) {
        persist({ ...data, expenses: data.expenses.map((e) => (e.id === dup.id ? { ...e, categoryId, memo: memo.trim() || e.memo } : e)) });
        setAmount(""); setMemo("");
        showToast("알림으로 들어온 기록에 카테고리를 붙였어요");
        return;
      }
    }

    /*
      현금(통장) 지출은 출금을 하나 딸려 만든다. 그런데 은행 알림으로 같은 출금이 이미
      들어와 있으면 그걸 또 만들면 통장에서 두 번 빠진다. 아직 아무 지출에도 안 이어진
      같은 날·같은 통장·같은 금액의 자동 출금이 있으면 새로 만들지 않고 거기에 잇는다.
    */
    const firstAcc = data.accounts?.[0]?.id;
    const bankOut = payMethod === "cash"
      ? (data.balanceEntries || []).find((b) => b.auto && !b.isAdjustment && b.type === "out" && !b.linkedFixedId && !b.transferId
          && Number(b.amount) === n && b.date === date && (b.accountId || firstAcc) === accountId
          && !data.expenses.some((e) => e.linkedBalanceId === b.id))
      : null;

    const linkedBalanceId = payMethod === "cash" ? (bankOut ? bankOut.id : "b" + Date.now()) : null;
    const expense = { id: "e" + Date.now(), amount: n, categoryId, date, memo: memo.trim(), paymentMethod: payMethod, cardId: payMethod === "card" ? cardId : null, linkedBalanceId };
    let next = { ...data, expenses: [...data.expenses, expense] };
    if (payMethod === "card") {
      next.cards = data.cards.map((c) => (c.id === cardId ? { ...c, bill: Number(c.bill || 0) + n } : c));
    } else if (!bankOut) {
      next.balanceEntries = [...(next.balanceEntries || []), { id: linkedBalanceId, type: "out", amount: n, date, memo: `${catName}${memo.trim() ? " · " + memo.trim() : ""}`, accountId }];
    }
    persist(next);
    setAmount(""); setMemo("");
    showToast(payMethod === "card" ? "카드값에 반영했어요" : bankOut ? "은행 알림으로 들어온 출금에 이었어요" : "통장에서 차감했어요");
  };

  return (
    <div>
      <h1 style={{ margin: "0 0 16px", color: T.cream, fontFamily: F.display, fontSize: 20.5, fontWeight: 700 }}>기록</h1>

      <PaymentInbox ctx={ctx} onPick={fillFrom} />

      <Field label="결제 수단">
        <div style={{ display: "flex", gap: 8 }}>
          {(data.cards || []).length > 0 && (
            <button onClick={() => setPayMethod("card")} aria-pressed={payMethod === "card"}
              style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "10px 0", borderRadius: 10, border: payMethod === "card" ? `2px solid ${T.gold}` : `1px solid ${T.border}`, background: payMethod === "card" ? T.gold + "22" : "transparent", color: T.cream, fontSize: 15.5, fontWeight: 700, cursor: "pointer" }}>
              <CreditCard size={14} /> 카드
            </button>
          )}
          <button onClick={() => setPayMethod("cash")} aria-pressed={payMethod === "cash"}
            style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "10px 0", borderRadius: 10, border: payMethod === "cash" ? `2px solid ${T.good}` : `1px solid ${T.border}`, background: payMethod === "cash" ? T.good + "22" : "transparent", color: T.cream, fontSize: 15.5, fontWeight: 700, cursor: "pointer" }}>
            <Wallet size={14} /> 현금(통장)
          </button>
          <button onClick={() => setPayMethod("installment")} aria-pressed={payMethod === "installment"}
            style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "10px 0", borderRadius: 10, border: payMethod === "installment" ? `2px solid ${T.warn}` : `1px solid ${T.border}`, background: payMethod === "installment" ? T.warn + "22" : "transparent", color: T.cream, fontSize: 15.5, fontWeight: 700, cursor: "pointer" }}>
            <Repeat size={14} /> 고정지출
          </button>
        </div>
      </Field>

      {payMethod === "installment" ? (
        <InstallmentForm ctx={ctx} />
      ) : (
        <>
          <button onClick={() => setShowPaste(!showPaste)}
            style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "9px 0", borderRadius: 10,
              border: `1px dashed ${T.gold}`, background: "transparent", color: T.gold, fontSize: 14.5, fontWeight: 700, cursor: "pointer", marginBottom: showPaste ? 10 : 16 }}>
            <ClipboardPaste size={14} /> 결제 문자 붙여넣기로 채우기
          </button>
          {showPaste && (
            <div style={{ marginBottom: 16 }}>
              <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder="예: [현대카드] 승인 12,000원 07/20 14:23 스타벅스" aria-label="결제 문자"
                style={{ ...inputSty(T), height: 80, fontSize: 14.5, marginBottom: 8 }} />
              <button onClick={applyParse} style={primaryBtn(T)}>읽어오기</button>
            </div>
          )}

          <Field label="금액" htmlFor="add-amount">
            <MoneyInput value={amount} onChange={setAmount} big id="add-amount" />
            <QuickAmountButtons amount={amount} setAmount={setAmount} />
          </Field>

          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            <div style={{ flex: 1 }}>
              <label htmlFor="add-category" style={{ display: "block", color: T.muted, fontSize: 15, marginBottom: 7 }}>카테고리</label>
              <div style={{ position: "relative" }}>
                <span aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", width: 9, height: 9, borderRadius: "50%", background: data.categories.find((c) => c.id === categoryId)?.color || T.muted, pointerEvents: "none" }} />
                <select id="add-category" value={categoryId}
                  onChange={(e) => { if (e.target.value === "__new__") { setNewCatMode(true); setNewCatColor(nextFreeColor(data.categories)); } else { setCategoryId(e.target.value); setNewCatMode(false); } }}
                  style={{ ...inputSty(T), paddingLeft: 28, appearance: "auto" }}>
                  {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  <option value="__new__">+ 새 카테고리</option>
                </select>
              </div>
            </div>
            {payMethod === "card" && (data.cards || []).length > 0 && (
              <div style={{ flex: 1 }}>
                <label htmlFor="add-card" style={{ display: "block", color: T.muted, fontSize: 15, marginBottom: 7 }}>카드</label>
                <select id="add-card" value={cardId} onChange={(e) => setCardId(e.target.value)} style={inputSty(T)}>
                  {data.cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            )}
            {payMethod === "cash" && (data.accounts || []).length > 1 && (
              <div style={{ flex: 1 }}>
                <label htmlFor="add-account" style={{ display: "block", color: T.muted, fontSize: 15, marginBottom: 7 }}>통장</label>
                <select id="add-account" value={accountId} onChange={(e) => setAccountId(e.target.value)} style={inputSty(T)}>
                  {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            )}
          </div>

          {newCatMode && (
            <div style={{ marginTop: -8, marginBottom: 16, background: T.bg2, borderRadius: 10, padding: 12 }}>
              <input value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="카테고리 이름 — 예: 보험료" aria-label="새 카테고리 이름" style={{ ...inputSty(T), marginBottom: 8 }} autoFocus />
              <div style={{ marginBottom: 10 }}>
                <CategoryColorPicker T={T} categories={data.categories} value={newCatColor} onChange={setNewCatColor} />
              </div>
              <button onClick={addCategory} style={primaryBtn(T)}>카테고리 추가</button>
            </div>
          )}

          {payMethod === "card" && (data.cards || []).length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ color: T.muted, fontSize: 15, marginBottom: 7 }}>할부</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {["", "2", "3", "6", "12"].map((m) => (
                  <button key={m || "0"} onClick={() => setInstMonths(m)} aria-pressed={instMonths === m}
                    style={{ flex: "1 0 52px", padding: "8px 0", borderRadius: 8, border: instMonths === m ? `2px solid ${T.gold}` : `1px solid ${T.border}`, background: instMonths === m ? T.gold + "22" : "transparent", color: T.cream, fontSize: 14.5, fontWeight: 700, cursor: "pointer" }}>
                    {m ? `${m}개월` : "일시불"}
                  </button>
                ))}
                <input type="number" inputMode="numeric" value={["", "2", "3", "6", "12"].includes(instMonths) ? "" : instMonths}
                  onChange={(e) => setInstMonths(e.target.value)} placeholder="직접" aria-label="할부 개월 직접 입력"
                  style={{ ...inputSty(T), flex: "1 0 60px", width: 60, padding: "8px", fontFamily: F.mono, textAlign: "center" }} />
              </div>
              {Number(instMonths) >= 2 && Number(amount) > 0 && (
                <div style={{ color: T.muted, fontSize: 13, marginTop: 6 }}>
                  매달 {fmtWon(Math.floor(Number(amount) / Number(instMonths)))}씩 {instMonths}개월 동안 고정지출(할부)로 나가요. 이번 달 카드값엔 첫 달 몫만 들어가요.
                </div>
              )}
            </div>
          )}

          <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
            <div style={{ flex: 1 }}>
              <label htmlFor="add-date" style={{ display: "block", color: T.muted, fontSize: 15, marginBottom: 7 }}>날짜</label>
              <input id="add-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} style={inputSty(T)} />
            </div>
            <div style={{ flex: 1.4 }}>
              <label htmlFor="add-memo" style={{ display: "block", color: T.muted, fontSize: 15, marginBottom: 7 }}>메모 (선택)</label>
              <input id="add-memo" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 스타벅스" style={inputSty(T)} />
            </div>
          </div>

          <button onClick={submit} style={{ ...primaryBtn(T), padding: "14px 0", fontSize: 16.5 }}>
            <Check size={16} aria-hidden="true" style={{ marginRight: 6, verticalAlign: -3 }} />
            기록하기
          </button>
        </>
      )}
    </div>
  );
}

function InstallmentForm({ ctx }) {
  const T = useTheme();
  const { data, persist, showToast, curKey } = ctx;
  const [fixedName, setFixedName] = useState("");
  const [fixedAmount, setFixedAmount] = useState("");
  const [isInstallment, setIsInstallment] = useState(false);
  const [totalMonths, setTotalMonths] = useState("");
  const [startInstallment, setStartInstallment] = useState("1");
  const [fixedDefaults] = useState(() => findRecentFixedDefaults(data));
  const [fixedPaymentMethod, setFixedPaymentMethod] = useState("cash");
  const [fixedCardId, setFixedCardId] = useState(fixedDefaults.cardId);
  const [fixedAccountId, setFixedAccountId] = useState(fixedDefaults.accountId);
  const [autoPayDay, setAutoPayDay] = useState("");
  const [fixedCatId, setFixedCatId] = useState("");
  const [overrideEditId, setOverrideEditId] = useState(null);
  const [overrideInput, setOverrideInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [sortKey, setSortKey] = useState("amountDesc");
  const [reassignEditId, setReassignEditId] = useState(null);
  const [listOpen, setListOpen] = useState(false);
  const fixedList = data.fixedExpenses || [];

  const reassignFixed = (f, newId) => {
    const field = (f.paymentMethod || "cash") === "card" ? "cardId" : "accountId";
    const updated = data.fixedExpenses.map((x) => (x.id === f.id ? { ...x, [field]: newId } : x));
    persist({ ...data, fixedExpenses: updated });
    setReassignEditId(null);
    showToast("변경했어요");
  };

  const removeFixed = (id) => {
    const f = data.fixedExpenses.find((x) => x.id === id);
    if (!f) return;
    if (!window.confirm(`"${f.name}" 표기내역을 삭제할까요?`)) return;
    persist({ ...data, fixedExpenses: data.fixedExpenses.filter((x) => x.id !== id) });
  };
  const addFixed = () => {
    const n = Number(fixedAmount);
    if (!fixedName.trim()) return showToast("표기내역을 입력해주세요");
    if (!n || n <= 0) return showToast("금액을 입력해주세요");
    if (fixedPaymentMethod === "card" && !fixedCardId) return showToast("카드를 먼저 등록/선택하세요");
    if (fixedPaymentMethod === "cash" && !fixedAccountId) return showToast("통장을 먼저 등록/선택하세요");
    let item;
    if (isInstallment) {
      const tm = Number(totalMonths); const si = Number(startInstallment);
      if (!tm || tm < 1) return showToast("총 개월수를 입력해주세요");
      if (!si || si < 1 || si > tm) return showToast("현재 회차를 올바르게 입력해주세요 (1~총개월수)");
      item = { id: "f" + Date.now(), name: fixedName.trim(), baseAmount: n, totalMonths: tm, startInstallment: si, setupMonthKey: curKey, overrides: {}, paymentMethod: fixedPaymentMethod, cardId: fixedPaymentMethod === "card" ? fixedCardId : null, accountId: fixedPaymentMethod === "cash" ? fixedAccountId : null, paidMonths: {}, autoPayDay: fixedPaymentMethod === "cash" && Number(autoPayDay) >= 1 ? Math.min(31, Number(autoPayDay)) : null, ...(fixedCatId ? { categoryId: fixedCatId } : {}) };
    } else {
      item = { id: "f" + Date.now(), name: fixedName.trim(), baseAmount: n, totalMonths: 0, startInstallment: 1, setupMonthKey: curKey, overrides: {}, paymentMethod: fixedPaymentMethod, cardId: fixedPaymentMethod === "card" ? fixedCardId : null, accountId: fixedPaymentMethod === "cash" ? fixedAccountId : null, paidMonths: {}, autoPayDay: fixedPaymentMethod === "cash" && Number(autoPayDay) >= 1 ? Math.min(31, Number(autoPayDay)) : null, ...(fixedCatId ? { categoryId: fixedCatId } : {}) };
    }
    persist({ ...data, fixedExpenses: [...(data.fixedExpenses || []), item] });
    setFixedName(""); setFixedAmount(""); setTotalMonths(""); setStartInstallment("1"); setIsInstallment(false); setAutoPayDay(""); setFixedCatId("");
    showToast("표기내역을 추가했어요");
  };
  const saveOverride = (f, onward) => {
    const n = Number(overrideInput);
    if (!n || n <= 0) return showToast("금액을 입력해주세요");
    const updated = data.fixedExpenses.map((x) => (x.id !== f.id ? x
      : onward ? changeFixedAmountFrom(x, curKey, n) : { ...x, overrides: { ...x.overrides, [curKey]: n } }));
    persist({ ...data, fixedExpenses: updated });
    setOverrideEditId(null); setOverrideInput("");
    showToast(onward ? "이번 달부터 금액을 바꿨어요(지난달까지는 그대로)" : "이번 달 금액만 바꿨어요");
  };
  // 이름 바꾸기(2026-12-21, "K9 할부 이름 바꾸고 싶은데 수정을 눌러도 안 된다") — 연필이 금액만 열었다
  const saveName = (f) => {
    const nm = nameInput.trim();
    if (!nm) return showToast("이름을 입력해주세요");
    if (nm === f.name) { setOverrideEditId(null); return; }
    persist({ ...data, fixedExpenses: data.fixedExpenses.map((x) => (x.id === f.id ? { ...x, name: nm } : x)) });
    setOverrideEditId(null); setOverrideInput("");
    showToast("이름을 바꿨어요");
  };
  const setFixedCat = (f, id) => {
    persist({ ...data, fixedExpenses: data.fixedExpenses.map((x) => (x.id === f.id ? { ...x, categoryId: id || null } : x)) });
    showToast("카테고리를 바꿨어요");
  };

  return (
    <div>
      {fixedList.length > 0 ? (
        <button onClick={() => setListOpen(!listOpen)}
          style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", background: T.bg2, border: `1px solid ${T.border}`, borderRadius: 10, cursor: "pointer", padding: "10px 12px", marginBottom: listOpen ? 8 : 16 }}>
          <span style={{ color: T.cream, fontSize: 15, fontWeight: 700 }}>등록된 표기내역 {fixedList.length}개</span>
          <span style={{ color: T.muted, fontSize: 13 }}>{listOpen ? "접기 ▲" : "보기 ▼"}</span>
        </button>
      ) : (
        <div style={{ color: T.muted, fontSize: 14, marginBottom: 16 }}>등록된 표기내역이 없어요. 아래에서 추가해보세요.</div>
      )}
      {listOpen && (
      <div style={{ background: T.bg2, borderRadius: 10, padding: 10, marginBottom: 16 }}>
        <FixedSortTabs sortKey={sortKey} setSortKey={setSortKey} />
        {sortFixedList(fixedList.map((f) => ({ ...f, info: fixedInfo(f, curKey) })), sortKey).map((f) => {
          const info = f.info;
          return (
            <div key={f.id} style={{ padding: "8px 4px", borderBottom: `1px solid ${T.border}` }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ color: T.cream, fontSize: 16, fontWeight: 600 }}>
                    {f.name}{info.label ? ` · ${info.label}` : ""}{!info.active ? " · 완료" : ""}
                    {info.isLast && <span style={{ color: T.warn, fontSize: 12, fontWeight: 700, marginLeft: 6 }}>마지막 회차</span>}
                  </div>
                  <div style={{ color: T.muted, fontSize: 14 }}>
                    {f.totalMonths ? "할부" : "매달 반복"} · 기본 {fmtWon(f.baseAmount)} · {(f.paymentMethod || "cash") === "card" ? (data.cards.find((c) => c.id === f.cardId)?.name || "카드") : (data.accounts.find((a) => a.id === f.accountId)?.name || "통장(자동이체)")}{f.autoPayDay ? ` · 매달 ${f.autoPayDay >= 31 ? "말일" : f.autoPayDay + "일"} 자동` : ""}
                  </div>
                  <select value={data.categories.some((c) => c.id === f.categoryId) ? f.categoryId : ""} onChange={(e) => setFixedCat(f, e.target.value)}
                    aria-label={`${f.name} 카테고리`} style={{ ...inputSty(T), marginTop: 4, padding: "4px 8px", fontSize: 13.5, width: "auto" }}>
                    <option value="">카테고리 없음</option>
                    {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                {(
                  <button onClick={() => { if (overrideEditId === f.id) { setOverrideEditId(null); return; } setOverrideEditId(f.id); setOverrideInput(String(info.amount)); setNameInput(f.name || ""); }} aria-label={`${f.name} 이름·금액 고치기`} aria-expanded={overrideEditId === f.id} style={{ background: "none", border: "none", cursor: "pointer", color: T.gold, width: 40, height: 40, marginInline: -8, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, }}><Pencil size={14} aria-hidden="true" /></button>
                )}
                <button onClick={() => setReassignEditId(reassignEditId === f.id ? null : f.id)} aria-label={`${f.name} 결제 ${(f.paymentMethod || "cash") === "card" ? "카드" : "통장"} 바꾸기`} aria-expanded={reassignEditId === f.id} style={{ background: "none", border: "none", cursor: "pointer", color: T.good, width: 40, height: 40, marginInline: -8, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, }}>
                  {(f.paymentMethod || "cash") === "card" ? <CreditCard size={14} aria-hidden="true" /> : <Wallet size={14} aria-hidden="true" />}
                </button>
                <button onClick={() => removeFixed(f.id)} aria-label={`${f.name} 삭제`} style={{ background: "none", border: "none", cursor: "pointer", color: T.danger, width: 40, height: 40, marginInline: -8, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, }}><X size={15} aria-hidden="true" /></button>
              </div>
              {overrideEditId === f.id && (
                <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
                  <input value={nameInput} onChange={(e) => setNameInput(e.target.value)} aria-label="이름" placeholder="이름"
                    style={{ ...inputSty(T), flex: 1, minWidth: 0 }} />
                  <button onClick={() => saveName(f)} style={{ ...primaryBtn(T), flex: "none", width: "auto", padding: "0 16px" }}>이름 저장</button>
                </div>
              )}
              {overrideEditId === f.id && info.active && (
                <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
                  <MoneyInput value={overrideInput} onChange={setOverrideInput} />
                </div>
              )}
              {overrideEditId === f.id && info.active && (
                <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
                  <button onClick={() => saveOverride(f, true)} style={{ ...primaryBtn(T), flex: 1 }}>이번 달부터 계속</button>
                  <button onClick={() => saveOverride(f, false)} style={{ ...primaryBtn(T), flex: 1, background: "transparent", color: T.cream, border: `1px solid ${T.border}` }}>이번 달만</button>
                </div>
              )}
              {reassignEditId === f.id && (
                <div style={{ marginTop: 6 }}>
                  <div style={{ color: T.muted, fontSize: 13, marginBottom: 4 }}>
                    {(f.paymentMethod || "cash") === "card" ? "다른 카드로 변경" : "다른 통장으로 변경"}
                  </div>
                  <select value={(f.paymentMethod || "cash") === "card" ? f.cardId : f.accountId} onChange={(e) => reassignFixed(f, e.target.value)} style={inputSty(T)}>
                    {((f.paymentMethod || "cash") === "card" ? data.cards : data.accounts).map((opt) => <option key={opt.id} value={opt.id}>{opt.name}</option>)}
                  </select>
                </div>
              )}
            </div>
          );
        })}
      </div>
      )}

      <Field label="표기내역">
        <input value={fixedName} onChange={(e) => setFixedName(e.target.value)} placeholder="이름 — 예: 실손보험, 넷플릭스" aria-label="고정지출 이름" style={inputSty(T)} />
      </Field>
      <Field label="월 납입 금액">
        <MoneyInput value={fixedAmount} onChange={setFixedAmount} />
        <QuickAmountButtons amount={fixedAmount} setAmount={setFixedAmount} />
      </Field>
      <Field label="카테고리 (선택)">
        <select value={fixedCatId} onChange={(e) => setFixedCatId(e.target.value)} aria-label="고정지출 카테고리" style={inputSty(T)}>
          <option value="">카테고리 없음</option>
          {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <Field label="반복 유형">
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setIsInstallment(false)} style={{ flex: 1, padding: "8px 0", borderRadius: 8, border: !isInstallment ? `2px solid ${T.gold}` : `1px solid ${T.border}`, background: !isInstallment ? T.gold + "22" : "transparent", color: T.cream, fontSize: 15, fontWeight: 700, cursor: "pointer" }}>매달 반복</button>
          <button onClick={() => setIsInstallment(true)} style={{ flex: 1, padding: "8px 0", borderRadius: 8, border: isInstallment ? `2px solid ${T.gold}` : `1px solid ${T.border}`, background: isInstallment ? T.gold + "22" : "transparent", color: T.cream, fontSize: 15, fontWeight: 700, cursor: "pointer" }}>할부</button>
        </div>
        {isInstallment && (
          <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
            <div style={{ flex: 1 }}>
              <div style={{ color: T.muted, fontSize: 13, marginBottom: 3 }}>총 개월수</div>
              <input type="number" value={totalMonths} onChange={(e) => setTotalMonths(e.target.value)} placeholder="0" style={{ ...inputSty(T), fontFamily: F.mono }} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ color: T.muted, fontSize: 13, marginBottom: 3 }}>현재 회차</div>
              <input type="number" value={startInstallment} onChange={(e) => setStartInstallment(e.target.value)} placeholder="1" style={{ ...inputSty(T), fontFamily: F.mono }} />
            </div>
          </div>
        )}
      </Field>
      <Field label="결제 방식">
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setFixedPaymentMethod("cash")}
            style={{ flex: 1, padding: "8px 0", borderRadius: 8, border: fixedPaymentMethod === "cash" ? `2px solid ${T.good}` : `1px solid ${T.border}`, background: fixedPaymentMethod === "cash" ? T.good + "22" : "transparent", color: T.cream, fontSize: 15, fontWeight: 700, cursor: "pointer" }}>
            통장(자동이체)
          </button>
          <button onClick={() => setFixedPaymentMethod("card")}
            style={{ flex: 1, padding: "8px 0", borderRadius: 8, border: fixedPaymentMethod === "card" ? `2px solid ${T.gold}` : `1px solid ${T.border}`, background: fixedPaymentMethod === "card" ? T.gold + "22" : "transparent", color: T.cream, fontSize: 15, fontWeight: 700, cursor: "pointer" }}>
            카드
          </button>
        </div>
        {fixedPaymentMethod === "card" && (
          (data.cards || []).length > 0 ? (
            <select value={fixedCardId} onChange={(e) => setFixedCardId(e.target.value)} style={{ ...inputSty(T), marginTop: 8 }}>
              {data.cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          ) : (
            <div style={{ color: T.warn, fontSize: 14, marginTop: 8 }}>등록된 카드가 없어요. 설정에서 먼저 카드를 등록해주세요.</div>
          )
        )}
        {fixedPaymentMethod === "card" && !isInstallment && (
          <div style={{ color: T.muted, fontSize: 12.5, marginTop: 8 }}>할부가 아닌 매달 반복 결제(구독 등)는 자동으로 카드값에 안 잡혀요. 실제 결제되면 홈에서 &lsquo;카드반영&rsquo; 버튼을 눌러야 카드값에 반영돼요.</div>
        )}
        {fixedPaymentMethod === "cash" && (data.accounts || []).length > 1 && (
          <select value={fixedAccountId} onChange={(e) => setFixedAccountId(e.target.value)} style={{ ...inputSty(T), marginTop: 8 }}>
            {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
        {fixedPaymentMethod === "cash" && (
          <div style={{ marginTop: 10 }}>
            <div style={{ color: T.muted, fontSize: 13.5, marginBottom: 6 }}>자동 출금처리 (선택)</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: T.muted, fontSize: 14 }}>매달</span>
              <input type="number" value={autoPayDay} onChange={(e) => setAutoPayDay(e.target.value)} placeholder="예: 25" min="1" max="31"
                style={{ ...inputSty(T), fontFamily: F.mono, width: 70, textAlign: "center" }} />
              <span style={{ color: T.muted, fontSize: 14 }}>일에 자동 출금</span>
              <button type="button" onClick={() => setAutoPayDay(Number(autoPayDay) >= 31 ? "" : "31")} aria-pressed={Number(autoPayDay) >= 31}
                style={{ padding: "6px 12px", borderRadius: 8, border: Number(autoPayDay) >= 31 ? `2px solid ${T.good}` : `1px solid ${T.border}`, background: Number(autoPayDay) >= 31 ? T.good + "22" : "transparent", color: T.cream, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>말일</button>
            </div>
            {Number(autoPayDay) >= 31 && <div style={{ color: T.muted, fontSize: 12.5, marginTop: 5 }}>매달 마지막 날(30일·31일, 2월은 28·29일)에 처리해요.</div>}
            <div style={{ color: T.muted, fontSize: 12.5, marginTop: 5 }}>비워두면 매달 홈에서 직접 &lsquo;출금처리&rsquo; 버튼을 눌러야 해요.</div>
          </div>
        )}
      </Field>
      <button onClick={addFixed} style={primaryBtn(T)}>표기내역 추가</button>
    </div>
  );
}

