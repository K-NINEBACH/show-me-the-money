// History tab: one unified feed of everything money-related (card/cash expenses,
// 대리결제, 입출금), scoped by time (이번달/전체/기간) and optionally narrowed by
// category (카드/대리결제/입출금). LedgerRow renders the expense rows within that feed.
import { useState, useMemo, useEffect } from "react";
import { Pencil, Trash2, ArrowDownCircle, ArrowUpCircle, Search, ArrowDownLeft, ArrowUpRight, Scale } from "lucide-react";
import { useTheme, F, paperCard, inputSty, primaryBtn } from "../lib/theme";
import { fmtWon, createdTime, dateStrFor, monthKeyOffset, todayISO, netAmount, potIds, isPotBalance, isPotExpense, isPotFixed, findBankDeposit, detachDeposit } from "../lib/data";
import { MoneyInput, QuickAmountButtons, CatBadge } from "../components/common";
import { settleReceivable } from "./Home";

/*
  내역 줄의 공용 조각. 지출·대리결제·입출금 세 종류가 한 목록에 섞이는데, 예전엔
  줄마다 틀이 달랐다 — 지출은 날짜가 아래 줄에 '2026-09-10', 입출금은 금액 옆에
  '09-10'. 한 목록 안에서 같은 정보가 다른 자리·다른 모양으로 나오면 훑어 내려갈
  때 눈이 매번 다시 찾아야 한다. 이제 셋 다 [제목·배지 / 메모 / 날짜 | 금액 | 버튼].

  흐린 글자는 T.inkMuted — 예전엔 #8A7E5E·#9A8E6E가 박혀 있어 테마를 안 따라갔고
  종이 위 대비가 2.8~3.9로 전 테마에서 기준(4.5) 미달이었다.
*/
// 제목과 배지를 한 줄에 흘려 두고, 넘치면 배지가 다음 줄 맨 앞부터 이어진다.
// 예전엔 배지마다 왼쪽 여백을 붙여서, 줄이 넘어가면 그 여백까지 같이 넘어가
// 들여쓰기처럼 보였다.
function rowTitle(T) { return { display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 7, rowGap: 3, color: T.ink, fontSize: 16, fontWeight: 600, lineHeight: 1.45 }; }
function rowSub(T) { return { color: T.inkMuted, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }; }
function rowDate(T) { return { color: T.inkMuted, fontSize: 12.5, fontFamily: F.mono, marginTop: 3 }; }
function Badge({ color, children }) {
  return <span style={{ fontSize: 12, fontWeight: 700, color, whiteSpace: "nowrap" }}>{children}</span>;
}

/*
  아이콘만 있는 버튼. 예전엔 이름이 없어 스크린리더가 "버튼"이라고만 읽었고,
  누르는 영역이 22px 남짓이라 금액 옆 휴지통을 스치듯 잘못 누르기 쉬웠다.
  보이는 아이콘 크기는 그대로 두고 누르는 영역만 40px로 넓힌다.
*/
function IconBtn({ label, color, onClick, children }) {
  return (
    <button onClick={onClick} aria-label={label}
      style={{ background: "none", border: "none", cursor: "pointer", color, width: 36, height: 40, marginInline: -4, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      {children}
    </button>
  );
}

/*
  **제목은 가맹점, 카테고리는 태그**(2026-09-21). 예전엔 '식비·교통·미분류'가 굵은 제목이고
  정작 찾는 이름(코스트코·쏘카)이 작은 회색 줄이었다. 같은 카테고리가 줄줄이 이어지면
  제목이 다 똑같아 보여서 눈이 걸릴 데가 없었다. 가맹점이 없으면 카테고리를 제목으로 쓴다.
*/
/*
  **내역 한 줄 — 새 디자인(2026-09-26)**: 카테고리 아이콘 동그라미 · 가맹점(굵게) · 흐린 한 줄
  ("식비 · 현대카드 · 자동") · 오른쪽 금액. 예전의 알록달록한 태그 여러 개 대신 흐린 한 줄로 모았다.
  **줄 전체를 누르면 고치기**가 열린다(연필 아이콘은 뺐다 — 줄마다 있으면 목록이 시끄럽다).
*/
export function LedgerRow({ e, cat, methodLabel, methodColor, dateNode, onEdit, onDelete, categories, onPickCat }) {
  const T = useTheme();
  const catName = cat ? cat.name : "미분류";
  const title = e.memo || catName;
  // 적요가 카테고리 이름과 같으면 같은 말을 두 번 적지 않는다. '자동'은 알림에서 확인 없이 들어온 줄
  const tags = [e.memo && e.memo !== catName ? catName : null, methodLabel, e.auto ? "자동" : null, e.fromStatement ? "명세서" : null].filter(Boolean).join(" · ");
  const Body = onEdit ? "button" : "div";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 0", borderBottom: `1px solid ${T.paperLine}` }}>
      {/* **아이콘을 누르면 바로 카테고리 고르기**(2026-11-16, 사용자: "매번 여러 번 거쳐서 들어가기 귀찮아").
          보이지 않는 select를 아이콘 위에 겹쳐 휴대폰의 고르기 창이 바로 뜬다. 그 한 줄만 바꾼다. */}
      {onPickCat ? (
        <div style={{ position: "relative", flexShrink: 0 }}>
          <CatBadge name={catName} color={cat?.color} />
          <select value={cat?.id || ""} aria-label={`${title} 카테고리 바꾸기 (지금 ${catName})`}
            onChange={(ev) => onPickCat(ev.target.value)}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", fontSize: 16 }}>
            <option value="">미분류</option>
            {(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      ) : <CatBadge name={catName} color={cat?.color} />}
      <Body {...(onEdit ? { onClick: onEdit, "aria-label": `${title} ${fmtWon(e.amount)} 고치기` } : {})}
        style={{ flex: 1, minWidth: 0, background: "none", border: "none", padding: 0, textAlign: "left", cursor: onEdit ? "pointer" : "default", fontFamily: "inherit", color: "inherit" }}>
        <div style={{ color: T.ink, fontSize: 15, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</div>
        <div style={{ color: T.inkMuted, fontSize: 12, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {tags}{e.reimbursedAmount != null && <span style={{ color: T.good, fontWeight: 700 }}> · 정산받음 {fmtWon(e.reimbursedAmount)}</span>}
        </div>
        {dateNode}
      </Body>
      {/* 금액을 눌러도 고치기(2026-11-21 화면 시험 — 금액 칸은 버튼 밖이라 눌러도 아무 일이 없었다) */}
      <div onClick={onEdit || undefined} aria-hidden="true" style={{ color: T.ink, fontFamily: F.mono, fontVariantNumeric: "tabular-nums", fontWeight: 700, fontSize: 15.5, textAlign: "right", whiteSpace: "nowrap", cursor: onEdit ? "pointer" : "default" }}>−{fmtWon(e.amount)}</div>
      {onDelete && <IconBtn label={`${title} ${fmtWon(e.amount)} 삭제`} color={T.inkMuted} onClick={onDelete}><Trash2 size={15} aria-hidden="true" /></IconBtn>}
    </div>
  );
}

/*
  **할부로 결제한 건도 결제한 날 내역에 보인다**(2026-10-01, 사용자: "할부라고 해도 일단 오늘 결제한 건데 내역에 떠야
  되는 거 아니야?"). 할부는 총액을 지출로 넣으면 이번 달 카드값에 통째로 잡히므로 고정지출(할부)로 등록한다 — 그래서
  내역엔 안 보였다. 이 줄은 **보여 주기만** 한다: 합계·그날 합계에는 안 넣는다(이번 달 몫은 이미 고정지출로 카드값·여유에
  들어 있다 — 또 넣으면 두 번 잡힌다). 총액은 크게, 이번 달 몫은 흐린 글씨로.
*/
function InstallmentRow({ f, card, dateNode }) {
  const T = useTheme();
  const first = Number(f.overrides?.[f.setupMonthKey] ?? f.baseAmount);
  // 1~말일 사용분이 다음 달 결제일에 청구된다 — 10/1에 산 1회차는 11/12에 나간다(사용자 확인 2026-10-01)
  const billMonth = Number(monthKeyOffset(f.setupMonthKey, 1).slice(5));
  const cardName = card?.name || "카드";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 0", borderBottom: `1px solid ${T.paperLine}` }}>
      <CatBadge name="할부" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ color: T.ink, fontSize: 15, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{String(f.name).replace(/\s*할부$/, "")}</div>
        <div style={{ color: T.inkMuted, fontSize: 12, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {f.totalMonths}개월 할부 · {cardName}{f.auto ? " · 자동" : ""}
        </div>
        {dateNode}
      </div>
      <div style={{ textAlign: "right", flexShrink: 0 }}>
        <div style={{ color: T.ink, fontFamily: F.mono, fontVariantNumeric: "tabular-nums", fontWeight: 700, fontSize: 15.5, whiteSpace: "nowrap" }}>−{fmtWon(f.purchaseAmount)}</div>
        <div style={{ color: T.inkMuted, fontSize: 11.5, marginTop: 2, whiteSpace: "nowrap" }}>{billMonth}월{card?.payDay ? ` ${card.payDay}일` : ""}부터 {fmtWon(first)}</div>
      </div>
    </div>
  );
}

// 대리결제 한 줄 — 정산 상태(미정산/정산완료/부족분·초과분)를 태그로 붙여서,
// 카드/현금 어느 쪽으로 결제했든 결과가 어떻게 됐는지 한눈에 보이게 함. 미정산이면
// 여기서 바로 정산까지 할 수 있음 — 홈 화면까지 갈 필요 없이.
function ReceivableRow({ ctx, e, cat, onDelete, dateNode }) {
  const T = useTheme();
  const [settling, setSettling] = useState(false);
  const [repaidInput, setRepaidInput] = useState("");
  const diff = e.settled ? Number(e.repaidAmount) - Number(e.amount) : null;
  const methodLabel = (e.paymentMethod || "cash") === "card" ? "카드" : "현금";
  const openSettle = () => { setSettling(true); setRepaidInput(String(e.amount)); };
  const confirmSettle = () => { settleReceivable(ctx, e, repaidInput); setSettling(false); setRepaidInput(""); };
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderBottom: `1px dashed ${T.paperLine}` }}>
        <CatBadge name={cat ? cat.name : "대리결제"} color={cat?.color} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={rowTitle(T)}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{e.memo || (cat ? cat.name : "대리결제")}</span>
            <Badge color={T.inkMuted}>대리결제 · {methodLabel}</Badge>
          </div>
          {dateNode}
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 3, flexShrink: 0 }}>
          <span style={{ color: T.ink, fontFamily: F.mono, fontVariantNumeric: "tabular-nums", fontWeight: 700, fontSize: 16 }}>{fmtWon(e.amount)}</span>
          {!e.settled && <span style={{ color: T.warn, fontSize: 11, fontWeight: 700 }}>미정산</span>}
          {e.settled && diff === 0 && <span style={{ color: T.good, fontSize: 11, fontWeight: 700 }}>정산완료</span>}
          {e.settled && diff < 0 && <span style={{ color: T.danger, fontSize: 11, fontWeight: 700 }}>부족분 {fmtWon(-diff)} 카드값</span>}
          {e.settled && diff > 0 && <span style={{ color: T.good, fontSize: 11, fontWeight: 700 }}>초과분 {fmtWon(diff)} 통장</span>}
        </div>
        {!e.settled && !settling && (
          <IconBtn label={`${e.memo || "대리결제"} 정산`} color={T.gold} onClick={openSettle}><Pencil size={15} aria-hidden="true" /></IconBtn>
        )}
        <IconBtn label={`${e.memo || "대리결제"} ${fmtWon(e.amount)} 삭제`} color={T.danger} onClick={onDelete}><Trash2 size={15} aria-hidden="true" /></IconBtn>
      </div>
      {settling && (
        <div style={{ marginBottom: 8, background: T.mode === "dark" ? "#00000022" : "#00000008", borderRadius: 8, padding: 8 }}>
          <div style={{ color: T.muted, fontSize: 13.5, marginBottom: 5 }}>실제 상환받은 금액 (부족분→카드값, 초과분→통장)</div>
          <MoneyInput value={repaidInput} onChange={setRepaidInput} autoFocus />
          <QuickAmountButtons amount={repaidInput} setAmount={setRepaidInput} />
          <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
            <button onClick={() => setSettling(false)} style={{ flex: 1, padding: "7px 0", borderRadius: 6, border: `1px solid ${T.border}`, background: "transparent", color: T.cream, fontSize: 14.5, cursor: "pointer" }}>취소</button>
            <button onClick={confirmSettle} style={{ flex: 2, ...primaryBtn(T), padding: "7px 0" }}>정산 확정</button>
          </div>
        </div>
      )}
    </div>
  );
}

/*
  입출금 한 줄. 지출 줄과 같은 틀로 맞췄다 — 예전엔 메모를 제목에 이어 붙여서
  '입금 · 코스트코코리아 대리결제 정산'이 세 줄로 접히고 금액 칸을 밀어냈다.

  '자동' 배지를 여기에도 붙인다. 은행 알림으로 들어온 입출금에 auto 표시가 있는데
  이 줄은 그걸 안 그려서, 지출과 달리 무엇이 자동으로 들어왔는지 안 보였다.
  통장이 여럿이라 어느 통장인지도 같이 적는다.
*/
function BalanceRow({ b, accountName, onDelete, onEdit, dateNode, cat, categories, onPickCat }) {
  const T = useTheme();
  const kind = b.isAdjustment ? "잔액 맞춤" : b.transferId ? "이체" : b.type === "in" ? "입금" : "출금";
  // 지출 줄과 같은 모양 — 적요가 제목, 종류·통장·자동은 흐린 한 줄. 입금은 초록 +, 출금은 − (2026-09-26)
  const tags = [cat ? cat.name : null, b.memo && b.memo !== kind ? kind : null, accountName, b.auto ? "자동" : null].filter(Boolean).join(" · ");
  const inflow = b.type === "in";
  const color = b.isAdjustment ? T.inkMuted : inflow ? T.good : T.danger;
  // 지출 줄처럼 줄을 누르면 고치기(2026-11-16) — 잔액 맞춤은 거래가 아니라 고칠 게 없다(지우기만)
  const Body = onEdit ? "button" : "div";
  // **입출금에도 카테고리**(2026-11-26, "내역에서 입출금 한 것도 카테고리 넣을 수 있게") — 지출 줄처럼 아이콘을 누르면 고르기.
  // 이름표일 뿐이다: 통장 입출금은 쓴 돈 합계·많이 쓴 곳에 원래 안 들어가고, 카테고리를 붙여도 그대로다.
  const badge = cat ? <CatBadge name={cat.name} color={cat.color} /> : <CatBadge name={kind} color={color} icon={b.isAdjustment ? Scale : inflow ? ArrowDownLeft : ArrowUpRight} />;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 0", borderBottom: `1px solid ${T.paperLine}` }}>
      {onPickCat ? (
        <div style={{ position: "relative", flexShrink: 0 }}>
          {badge}
          <select value={cat?.id || ""} aria-label={`${b.memo || kind} 카테고리 바꾸기 (지금 ${cat ? cat.name : "없음"})`}
            onChange={(ev) => onPickCat(ev.target.value)}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", fontSize: 16 }}>
            <option value="">카테고리 없음</option>
            {(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      ) : badge}
      <Body {...(onEdit ? { onClick: onEdit, "aria-label": `${kind} ${b.memo || ""} ${fmtWon(b.amount)} 고치기` } : {})}
        style={{ flex: 1, minWidth: 0, background: "none", border: "none", padding: 0, textAlign: "left", cursor: onEdit ? "pointer" : "default", fontFamily: "inherit", color: "inherit" }}>
        <div style={{ color: T.ink, fontSize: 15, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.memo || kind}</div>
        {tags && <div style={{ color: T.inkMuted, fontSize: 12, marginTop: 2 }}>{tags}</div>}
        {dateNode}
      </Body>
      <div onClick={onEdit || undefined} aria-hidden="true" style={{ color: inflow ? T.good : T.ink, fontFamily: F.mono, fontVariantNumeric: "tabular-nums", fontWeight: 700, fontSize: 15.5, whiteSpace: "nowrap", cursor: onEdit ? "pointer" : "default" }}>
        {inflow ? "+" : "−"}{fmtWon(b.amount)}
      </div>
      <IconBtn label={`${kind} ${b.memo || ""} ${fmtWon(b.amount)} 삭제`} color={T.inkMuted} onClick={onDelete}><Trash2 size={15} aria-hidden="true" /></IconBtn>
    </div>
  );
}

/** 날짜 묶음 머리글 — "9월 17일 (목) · 633,020원" */
function DayHead({ T, date, total, first }) {
  const d = new Date(`${date}T12:00:00`);
  const wd = ["일", "월", "화", "수", "목", "금", "토"][d.getDay()];
  const today = date === todayISO();
  return (
    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8,
      padding: first ? "6px 0 8px" : "18px 0 8px", marginTop: first ? 0 : 6, borderTop: first ? "none" : `1px solid ${T.paperLine}` }}>
      <span style={{ color: today ? T.gold : T.ink, fontSize: 14.5, fontWeight: 800 }}>
        {today ? "오늘" : `${d.getMonth() + 1}월 ${d.getDate()}일`} <span style={{ fontWeight: 400 }}>({wd})</span>
      </span>
      {total > 0 && <span style={{ color: T.ink, fontFamily: F.mono, fontSize: 14, fontWeight: 700 }}>{fmtWon(total)}</span>}
    </div>
  );
}

export function LedgerView({ ctx }) {
  const T = useTheme();
  const { data, persist, showToast, curKey } = ctx;
  const [timeScope, setTimeScope] = useState("cycle"); // cycle | all | range
  /*
    **내 돈 / 따로 보는 통장(데이트 통장)으로 나눠 본다**(2026-11-22, data.js personalView). 따로 보는 통장·카드가 없으면 단추도 없고 전부 보인다.
    합계·날짜별 합도 고른 쪽만 센다. 고치기·지우기는 그대로(기록은 하나).
  */
  const pIds = useMemo(() => potIds(data), [data.accounts, data.cards]);
  const [side, setSide] = useState("mine"); // mine | pot
  const potTitle = "데이트 통장";
  const sideOk = (isPot) => !pIds.any || (side === "pot" ? isPot : !isPot);
  const [category, setCategory] = useState("all"); // all | card | receivable | balance
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [amountSort, setAmountSort] = useState("date"); // date | amountDesc | amountAsc
  const [rangeStart, setRangeStart] = useState(dateStrFor(monthKeyOffset(curKey, -2), 1));
  const [rangeEnd, setRangeEnd] = useState(todayISO());
  const catMap = Object.fromEntries(data.categories.map((c) => [c.id, c]));
  /*
    **미분류를 그 자리에서 정한다**(2026-11-09, 사용자: "미분류로 체크되어 있는 애들 기준으로 바로 카테고리 설정할 수 있게").
    보기 → '미분류만'에서 줄 아래 단추를 누르면 **그 한 줄만** 정한다(같은 이름 다른 미분류를 같이 바꾸는 건 사용자가 빼 달라고 함, 같은 날).
    앞으로 새로 들어오는 같은 적요는 알아서 그 카테고리로 들어온다(data.js autoCategorize).
  */
  const setCat = (item, c) => {
    persist({ ...data, expenses: data.expenses.map((e) => (e.id === item.id ? { ...e, categoryId: c ? c.id : null, catTried: true } : e)) });
    showToast(c ? `'${c.name}'(으)로 정했어요` : "미분류로 뒀어요");
  };
  const setBalCat = (b, id) => {
    const c = data.categories.find((x) => x.id === id) || null;
    persist({ ...data, balanceEntries: (data.balanceEntries || []).map((x) => (x.id === b.id ? { ...x, categoryId: c ? c.id : undefined } : x)) });
    showToast(c ? `'${c.name}'(으)로 정했어요` : "카테고리를 뺐어요");
  };
  const [showSmallIn, setShowSmallIn] = useState(false);
  const searchLower = search.trim().toLowerCase();
  const matchesSearch = (e) => {
    if (!searchLower) return true;
    const catName = (catMap[e.categoryId]?.name || "").toLowerCase();
    return (e.memo || "").toLowerCase().includes(searchLower) || catName.includes(searchLower);
  };
  const dateInScope = (d) => {
    if (timeScope === "cycle") return d.slice(0, 7) === curKey;
    if (timeScope === "range") return d >= rangeStart && d <= rangeEnd;
    return true; // "all"
  };

  // 세 종류(카드·현금 지출/대리결제/입출금)를 시간 범위로 먼저 거르고,
  const scopedExpenses = useMemo(() => data.expenses.filter((e) => !e.isReceivable && dateInScope(e.date) && sideOk(isPotExpense(e, data, pIds))).filter(matchesSearch),
    [data.expenses, timeScope, curKey, rangeStart, rangeEnd, searchLower, side, pIds]);
  const scopedReceivables = useMemo(() => data.expenses.filter((e) => e.isReceivable && dateInScope(e.date) && sideOk(isPotExpense(e, data, pIds))).filter(matchesSearch),
    [data.expenses, timeScope, curKey, rangeStart, rangeEnd, searchLower, side, pIds]);
  const scopedBalance = useMemo(() => (data.balanceEntries || []).filter((b) => dateInScope(b.date) && sideOk(isPotBalance(b, pIds))).filter((b) => !searchLower || (b.memo || "").toLowerCase().includes(searchLower)),
    [data.balanceEntries, timeScope, curKey, rangeStart, rangeEnd, searchLower, side, pIds]);

  // 할부로 결제한 것 — 결제한 날짜(purchaseDate, 없으면 등록 시각 id)로 범위를 본다
  const instDateOf = (f) => {
    if (f.purchaseDate) return f.purchaseDate;
    const ms = Number(String(f.id).slice(1));
    if (ms > 1e12) { const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
    return `${f.setupMonthKey}-01`;
  };
  const scopedInstalls = useMemo(() => (data.fixedExpenses || [])
    .filter((f) => Number(f.purchaseAmount) > 0 && f.totalMonths > 0 && sideOk(isPotFixed(f, pIds)))
    .map((f) => ({ ...f, date: instDateOf(f) }))
    .filter((f) => dateInScope(f.date))
    .filter((f) => !searchLower || String(f.name).toLowerCase().includes(searchLower)),
    [data.fixedExpenses, timeScope, curKey, rangeStart, rangeEnd, searchLower, side, pIds]);

  // ...그다음 카테고리로 좁힘. "전체 흐름"이면 셋 다, 아니면 해당하는 것만.
  let categoryExpenses = [], categoryReceivables = [], categoryBalance = [], categoryInstalls = [];
  if (category === "all") {
    categoryExpenses = scopedExpenses; categoryReceivables = scopedReceivables; categoryBalance = scopedBalance; categoryInstalls = scopedInstalls;
  } else if (category === "card") {
    categoryInstalls = scopedInstalls;
    categoryExpenses = scopedExpenses.filter((e) => (e.paymentMethod || "cash") === "card");
    categoryReceivables = scopedReceivables.filter((e) => (e.paymentMethod || "cash") === "card");
  } else if (category === "receivable") {
    categoryReceivables = scopedReceivables;
  } else if (category === "balance") {
    categoryBalance = scopedBalance;
  } else if (category === "uncat") {
    // 미분류만 — 지운 카테고리를 가리키는 것도 미분류다(2026-11-09, 줄마다 카테고리 단추)
    categoryExpenses = scopedExpenses.filter((e) => !catMap[e.categoryId]);
  }

  const combined = useMemo(() => {
    const items = [
      ...categoryExpenses.map((e) => ({ kind: "expense", item: e, sortTime: createdTime(e), sortAmt: Number(e.amount) })),
      ...categoryReceivables.map((e) => ({ kind: "receivable", item: e, sortTime: createdTime(e), sortAmt: Number(e.amount) })),
      ...categoryBalance.map((b) => ({ kind: "balance", item: b, sortTime: createdTime(b), sortAmt: Number(b.amount) })),
      ...categoryInstalls.map((f) => ({ kind: "installment", item: f, sortTime: Number(String(f.id).slice(1)) || 0, sortAmt: Number(f.purchaseAmount) })),
    ];
    if (amountSort === "amountDesc") items.sort((a, b) => b.sortAmt - a.sortAmt);
    else if (amountSort === "amountAsc") items.sort((a, b) => a.sortAmt - b.sortAmt);
    else {
      // "최신순"은 실제 거래 날짜(date) 기준으로 최근 날짜가 위로 오는 게 맞는데, 예전엔
      // createdTime(=이 기록이 앱에 실제로 만들어진 시각)로만 정렬했음 — 자동이체처럼
      // 결제일과 앱에 실제로 반영된 시각이 어긋나는 항목이나, 나중에 지난 날짜로 수정한
      // 기록이 날짜 순서를 무시하고 계속 위쪽(또는 엉뚱한 자리)에 떠 있는 것처럼 보였음.
      // date는 항상 "YYYY-MM-DD"라 문자열 비교로 날짜순 정렬이 되고, 같은 날짜끼리는
      // 기존처럼 등록 시각으로 순서를 정함.
      items.sort((a, b) => {
        const byDate = b.item.date.localeCompare(a.item.date);
        return byDate !== 0 ? byDate : b.sortTime - a.sortTime;
      });
    }
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryExpenses, categoryReceivables, categoryBalance, categoryInstalls, amountSort]);

  // 최신순(날짜순)일 때만 날짜로 묶는다 — 금액순은 날짜가 섞여서 묶을 수가 없다
  const grouped = amountSort !== "amountDesc" && amountSort !== "amountAsc";

  /*
    **50원 이하 입금(이자 등)은 한 줄로 묶는다**(2026-11-26, 여자친구 폰 — "이자로 받는 1~50원은 일일이 적지 말고 한 번에").
    날짜순일 때 둘 이상이면 가장 최근 날짜 자리에 '작은 입금 N건 +합계' 한 줄, 누르면 펼친다. 합계·잔액 계산은 그대로.
  */
  const isSmallIn = (b) => b.type === "in" && !b.isAdjustment && !b.transferId && Number(b.amount) > 0 && Number(b.amount) <= 50;
  const feed = useMemo(() => {
    if (!grouped) return combined;
    const smalls = combined.filter((x) => x.kind === "balance" && isSmallIn(x.item));
    if (smalls.length < 2) return combined;
    const rest = combined.filter((x) => !(x.kind === "balance" && isSmallIn(x.item)));
    const date = smalls[0].item.date;
    const at = rest.findIndex((x) => x.item.date < date);
    const group = { kind: "smallin", item: { id: "smallin", date, rows: smalls.map((x) => x.item) } };
    rest.splice(at < 0 ? rest.length : at, 0, group);
    return rest;
  }, [combined, grouped]);
  const dayTotals = useMemo(() => {
    const m = {};
    for (const { kind, item } of combined) {
      if (kind !== "expense") continue;   // 그날 '쓴 돈'만 — 통장 입출금은 잔액을 옮긴 것이라 뺀다
      m[item.date] = (m[item.date] || 0) + netAmount(item);
    }
    return m;
  }, [combined]);

  /*
    합계는 내가 부담한 금액(netAmount)으로 낸다. 줄마다 보이는 숫자는 실제
    결제액이라 단순히 더하면 이 합계와 다른데, 그 차이가 곧 돌려받은 돈이다.
    그래서 아래 총계 옆에 얼마를 뺐는지 적어 준다 — 안 적으면 '이 줄들을
    더하면 이 금액이 아닌데?'가 된다. 이 저장소에서 세 번 나온 병이다.
  */
  const totalSpent = categoryExpenses.reduce((s, e) => s + netAmount(e), 0);
  const reimbursedInView = categoryExpenses.reduce((s, e) => s + Number(e.reimbursedAmount || 0), 0);
  const receivableTotal = categoryReceivables.reduce((s, e) => s + Number(e.amount), 0);
  // 카드값 실제 구성 = 카드로 기록된 지출 전액 + 대리결제 정산에서 모자라게 받아 카드값에
  // 얹힌 부분만(초과분·정산 전·정확히 받은 건은 카드값에 안 잡히므로 제외).
  const cardShortfallReceivables = categoryReceivables.filter((e) => e.settled && Number(e.repaidAmount) - Number(e.amount) < 0);
  const cardSettledShortfall = cardShortfallReceivables.reduce((s, e) => s + (Number(e.amount) - Number(e.repaidAmount)), 0);
  const cardListTotal = categoryExpenses.reduce((s, e) => s + netAmount(e), 0) + cardSettledShortfall;
  // "카드값에 반영된 지출 합계"에 카드 지출뿐 아니라 부족분이 카드값에 얹힌 대리결제도
  // 금액으로는 들어가 있는데, 옆의 건수는 카드 지출 개수만 세고 있어서 "전체 흐름"에서
  // 있었던 것과 같은 건수·금액 불일치가 있었음 — 부족분에 걸린 대리결제 건수도 같이 셈.
  const cardListCount = categoryExpenses.length + cardShortfallReceivables.length;
  // 잔액 맞춤은 들어오거나 나간 돈이 아니다 — 첫 자동 맞춤 한 번에 '입금 합계'가 통장 잔액만큼 부풀었다
  const balanceMoves = categoryBalance.filter((b) => !b.isAdjustment);
  const adjustCount = categoryBalance.length - balanceMoves.length;
  const balanceInTotal = balanceMoves.filter((b) => b.type === "in").reduce((s, b) => s + Number(b.amount), 0);
  const balanceOutTotal = balanceMoves.filter((b) => b.type === "out").reduce((s, b) => s + Number(b.amount), 0);

  /*
    **이미 결제한 카드값에 들어 있던 지출인가**(2026-09-13).

    카드값(bill)은 누적 한 칸이라, 지난달에 쓰고 '결제하기'로 이미 낸 지출을 지우거나
    금액을 고치면 **이번 달 카드값이** 그만큼 줄거나 늘었다. 잘못 들어간 옛 기록을 정리할
    때 딱 그렇게 되고, 그만큼 여유가 부풀었다. 결제한 시각(paidAtMs)보다 먼저 만든
    기록이면 이미 낸 돈이라 지금 카드값은 건드리지 않는다.
  */
  const paidBefore = (exp, cardId) => {
    const card = data.cards.find((c) => c.id === cardId);
    return !!card?.paidAtMs && createdTime(exp) > 0 && createdTime(exp) <= card.paidAtMs;
  };

  // Returns whether the delete actually happened, so callers (like the edit-form's
  // 삭제 button) know whether to also close the form or leave it open on cancel.
  const remove = (id) => {
    const exp = data.expenses.find((e) => e.id === id);
    if (!exp) return false;
    if (!window.confirm("이 기록을 삭제할까요? 연결된 카드값/통장 반영분도 함께 되돌아가요.")) return false;
    let next = { ...data, expenses: data.expenses.filter((e) => e.id !== id) };
    if (!exp.isReceivable) {
      if (exp.reimbursementBalanceId) {
        next.balanceEntries = detachDeposit(next.balanceEntries || data.balanceEntries, exp.reimbursementBalanceId);
      }
      if ((exp.paymentMethod || "cash") === "card") {
        const cid = exp.cardId || data.cards[0]?.id;
        if (!paidBefore(exp, cid)) {
          next.cards = data.cards.map((c) => (c.id === cid ? { ...c, bill: Math.max(0, Number(c.bill || 0) - Number(exp.amount)) } : c));
        }
        // "정기결제 카드반영" 항목을 홈의 완료취소 대신 여기서 바로 지우면, 원래 고정지출의
        // paidMonths가 이미 없어진 이 항목을 계속 가리키게 됨 — 그 연결을 같이 끊어줌.
        // 이번 달만 보면 안 된다(2026-09-11): 자동 등록은 결제가 일어난 달에 표시를
        // 적으므로(12/31 결제를 1/1에 읽으면 12월), 지난달 표시가 남아 그 달이 계속
        // 처리된 것으로 보였다. 이 기록을 가리키는 표시면 달과 상관없이 푼다.
        if (exp.isCardAdjustment) {
          next.fixedExpenses = data.fixedExpenses.map((x) => {
            const months = Object.keys(x.paidMonths || {}).filter((k) => x.paidMonths[k] === id);
            if (!months.length) return x;
            const pm = { ...x.paidMonths };
            months.forEach((k) => delete pm[k]);
            return { ...x, paidMonths: pm };
          });
        }
      } else if (exp.linkedBalanceId) {
        // 은행 알림으로 들어온 출금(auto)에 이어 둔 지출이면 그 출금은 남긴다 — 은행이
        // 알려 준 실제 돈의 움직임이라, 지출 기록을 지운다고 없던 일이 되지 않는다
        const linkedB = (data.balanceEntries || []).find((b) => b.id === exp.linkedBalanceId);
        if (!linkedB?.auto) {
          next.balanceEntries = (next.balanceEntries || data.balanceEntries || []).filter((b) => b.id !== exp.linkedBalanceId);
        }
      }
    } else if (exp.settled) {
      if (exp.settlementCardDelta && exp.settlementCardId) {
        next.cards = data.cards.map((c) => (c.id === exp.settlementCardId ? { ...c, bill: Math.max(0, Number(c.bill || 0) - Number(exp.settlementCardDelta)) } : c));
      } else if (exp.settlementBalanceId) {
        next.balanceEntries = (next.balanceEntries || data.balanceEntries || []).filter((b) => b.id !== exp.settlementBalanceId);
      }
    }
    persist(next);
    const settled = !exp.isReceivable && (exp.paymentMethod || "cash") === "card" && paidBefore(exp, exp.cardId || data.cards[0]?.id);
    showToast(settled ? "삭제했어요 · 이미 결제한 카드값이라 지금 카드값은 그대로예요" : "삭제했어요");
    return true;
  };
  const [editingId, setEditingId] = useState(null);
  const [editAmount, setEditAmount] = useState("");
  const [editCategoryId, setEditCategoryId] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editMemo, setEditMemo] = useState("");
  const [editPaymentMethod, setEditPaymentMethod] = useState("cash");
  const [editCardId, setEditCardId] = useState("");
  const [editAccountId, setEditAccountId] = useState("");
  const [reimburseInput, setReimburseInput] = useState("");
  const [reimburseOpen, setReimburseOpen] = useState(false);

  // 수정 폼을 켠 채로 기간/카테고리 필터를 바꾸면 그 항목이 목록에서 잠깐 사라졌다가,
  // 필터를 원래대로 되돌렸을 때 editingId가 그대로 남아있어서 수정 폼이 예고 없이 다시
  // 열려 있는 것처럼 보였음 — 필터가 바뀌면 수정 중이던 상태를 닫아버림.
  useEffect(() => { setEditingId(null); }, [timeScope, category, search]);

  // 대신 내준 돈을 나중에 돌려받았을 때 여기서 바로 기록 — 카드/현금 상관없이 아무
  // 지출에나 쓸 수 있음. 원래 지출 금액은 그대로 두고(카드값/통장 차감은 실제로 있었던
  // 일이니까), 돌려받은 돈만 순수 입금으로 남김. 그래서 부족분/초과분 나눌 필요가 없음 —
  // 얼마를 돌려받든 그냥 그만큼 입금.
  const confirmReimburse = (exp) => {
    const n = Number(reimburseInput);
    if (!n || n <= 0) return showToast("받은 금액을 입력해주세요");
    const aid = data.accounts?.[0]?.id;
    const catName = data.categories.find((c) => c.id === exp.categoryId)?.name || "지출";
    const memo = `${exp.memo || catName} 대리결제 정산`;
    // 은행 알림으로 이미 들어온 같은 금액의 입금이 있으면 거기에 잇는다(data.js findBankDeposit) — 먼저 받고 나중에 긁는 일도 있어 결제 일주일 전부터
    const from = new Date(`${exp.date}T12:00:00`);
    from.setDate(from.getDate() - 7);
    const since = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, "0")}-${String(from.getDate()).padStart(2, "0")}`;
    const bank = findBankDeposit(data, n, since);
    const entryId = bank ? bank.id : "b" + Date.now();
    persist({
      ...data,
      balanceEntries: bank
        ? data.balanceEntries.map((b) => (b.id === bank.id ? { ...b, memoBefore: b.memo, memo } : b))
        : [...(data.balanceEntries || []), { id: entryId, type: "in", amount: n, date: todayISO(), memo, accountId: aid }],
      expenses: data.expenses.map((x) => (x.id === exp.id ? { ...x, reimbursedAmount: n, reimbursedAt: todayISO(), reimbursementBalanceId: entryId } : x)),
    });
    setReimburseInput("");
    setReimburseOpen(false);
    showToast(bank ? `은행 알림으로 이미 들어온 ${fmtWon(n)} 입금에 이었어요` : `${fmtWon(n)} 받은 걸로 기록했어요`);
  };
  const cancelReimburse = (exp) => {
    const byBank = (data.balanceEntries || []).find((b) => b.id === exp.reimbursementBalanceId)?.auto;
    if (!window.confirm(byBank ? "정산 기록을 취소할까요? 은행 알림으로 들어온 입금은 그대로 두고 연결만 풀어요." : "정산 기록을 취소할까요? 통장에 들어온 입금 기록도 같이 삭제돼요.")) return;
    persist({
      ...data,
      balanceEntries: detachDeposit(data.balanceEntries, exp.reimbursementBalanceId),
      expenses: data.expenses.map((x) => (x.id === exp.id ? { ...x, reimbursedAmount: null, reimbursedAt: null, reimbursementBalanceId: null } : x)),
    });
    showToast("정산 기록을 취소했어요");
  };

  const startEdit = (e) => {
    setBalEditId(null);
    setEditingId(e.id);
    setEditAmount(String(e.amount));
    setEditCategoryId(e.categoryId || "");   // 자동으로 들어온 기록은 카테고리가 없다("" = 미분류)
    setEditDate(e.date);
    setEditMemo(e.memo || "");
    setEditPaymentMethod(e.paymentMethod || "cash");
    // e.cardId가 그 사이에 삭제된 카드를 가리키고 있으면(설정에서 카드 삭제 가능)
    // 셀렉트가 아무것도 안 고른 것처럼 보이다가, 안 건드리고 저장하면 어느 카드에도
    // 실제로는 반영이 안 되는데 "반영됐어요" 토스트만 뜨는 조용한 실패로 이어짐.
    const cardStillExists = data.cards.some((c) => c.id === e.cardId);
    setEditCardId(cardStillExists ? e.cardId : data.cards[0]?.id || "");
    const linked = e.linkedBalanceId ? (data.balanceEntries || []).find((b) => b.id === e.linkedBalanceId) : null;
    setEditAccountId(linked?.accountId || data.accounts[0]?.id || "");
    setReimburseInput(String(e.amount));
    setReimburseOpen(false);
  };
  const cancelEdit = () => setEditingId(null);

  const saveEdit = (exp) => {
    const n = Number(editAmount);
    if (!n || n <= 0) return showToast("금액을 입력해주세요");
    // 카테고리는 비워 둬도 된다 — 자동으로 들어온 기록은 원래 미분류다(2026-10-03: 식비로 보이는데 저장이 안 되던 것)
    if (editPaymentMethod === "card" && !editCardId) return showToast("카드를 선택해주세요");
    if (editPaymentMethod === "cash" && !editAccountId) return showToast("통장을 선택해주세요");

    let next = { ...data };
    // 은행 알림으로 들어온 출금(auto)에 이어 둔 지출이면 그 출금은 건드리지 않는다.
    // 예전엔 수정할 때마다 딸린 출금을 지우고 새로 만들어서, 은행이 알려 준 기록이
    // 앱이 만든 기록으로 바뀌어 버렸다(자동 표시도, 은행 날짜·금액도 사라짐).
    const linkedB = exp.linkedBalanceId ? (data.balanceEntries || []).find((b) => b.id === exp.linkedBalanceId) : null;
    const keepBank = !!linkedB?.auto;
    // 이미 결제한 카드값에 들어 있던 지출을 같은 카드 그대로 고치면 카드값은 안 건드린다
    const wasCard = (exp.paymentMethod || "cash") === "card";
    const oldCid = exp.cardId || data.cards[0]?.id;
    const settledCard = wasCard && paidBefore(exp, oldCid);
    const keepBill = settledCard && editPaymentMethod === "card" && editCardId === oldCid;
    if (wasCard) {
      if (!settledCard) next.cards = data.cards.map((c) => (c.id === oldCid ? { ...c, bill: Math.max(0, Number(c.bill || 0) - Number(exp.amount)) } : c));
    } else if (exp.linkedBalanceId && !keepBank) {
      next.balanceEntries = (data.balanceEntries || []).filter((b) => b.id !== exp.linkedBalanceId);
    }

    const catName = data.categories.find((c) => c.id === editCategoryId)?.name || "지출";
    let newLinkedBalanceId = null;
    if (editPaymentMethod === "card") {
      if (!keepBill) next.cards = (next.cards || data.cards).map((c) => (c.id === editCardId ? { ...c, bill: Number(c.bill || 0) + n } : c));
    } else if (keepBank) {
      newLinkedBalanceId = linkedB.id;   // 은행 기록은 그대로, 연결만 유지
    } else {
      newLinkedBalanceId = "b" + Date.now();
      next.balanceEntries = [...(next.balanceEntries || data.balanceEntries || []), { id: newLinkedBalanceId, type: "out", amount: n, date: editDate, memo: `${catName}${editMemo.trim() ? " · " + editMemo.trim() : ""}`, accountId: editAccountId }];
    }

    next.expenses = data.expenses.map((e) =>
      e.id === exp.id
        ? { ...e, amount: n, categoryId: editCategoryId || null, catTried: true, date: editDate, memo: editMemo.trim(), paymentMethod: editPaymentMethod, cardId: editPaymentMethod === "card" ? editCardId : null, linkedBalanceId: editPaymentMethod === "cash" ? newLinkedBalanceId : null }
        : e
    );
    // 고친 그 한 줄만 바꾼다 — 같은 이름의 다른 기록을 같이 바꾸지 않는다(2026-11-09 사용자가 빼 달라고 함).
    persist(next);
    setEditingId(null);
    showToast("수정했어요 · 카드값/통장에 바로 반영됐어요");
  };

  // 자동이체/출금처리로 생긴 balanceEntry는 linkedFixedId·linkedFixedMonth로 원래
  // 고정지출의 paidMonths를 가리킴 — 여기서 지워도 그쪽 마커는 안 지워지면(홈에서
  // "완료" 표시가 실제로는 없는 기록을 계속 가리키게 됨) 카드반영 삭제 때와 같은
  // 문제라 똑같이 정리해줌.
  /*
    **앱이 자동이체일에 만든 출금을 지우면 그 달은 '안 냄'**(2026-11-16, 사용자: 해지한 주택청약 자동이체를 지웠는데
    앱을 나갔다 들어올 때마다 다시 생긴다). 완료 표시만 지우면 autoProcessFixed가 '아직 안 나갔네' 하고 또 만든다.
    매달 반복만 — 할부는 건너뛰는 게 아니다(skipMonths 원칙). 해지했으면 고정지출 자체를 지워야 다음 달에도 안 생긴다.
  */
  const clearLinkedFixedMarker = (b, next) => {
    if (!b.linkedFixedId || !b.linkedFixedMonth) return next;
    return {
      ...next,
      fixedExpenses: (next.fixedExpenses || data.fixedExpenses).map((x) => {
        if (x.id !== b.linkedFixedId || x.paidMonths?.[b.linkedFixedMonth] !== b.id) return x;
        const pm = { ...x.paidMonths };
        delete pm[b.linkedFixedMonth];
        const skip = x.autoPayDay && !(x.totalMonths > 0) && !b.auto;
        return { ...x, paidMonths: pm, ...(skip ? { skipMonths: { ...(x.skipMonths || {}), [b.linkedFixedMonth]: true } } : {}) };
      }),
    };
  };

  const removeBalance = (id) => {
    const b = data.balanceEntries.find((x) => x.id === id);
    if (!b) return;
    if (b.transferId) {
      if (!window.confirm("이체 기록을 삭제할까요? 양쪽 통장 기록이 함께 삭제돼요.")) return;
      persist({ ...data, balanceEntries: data.balanceEntries.filter((x) => x.transferId !== b.transferId) });
      showToast("이체 기록을 삭제했어요");
      return;
    }
    if (!window.confirm("이 기록을 삭제할까요?")) return;
    let next = { ...data, balanceEntries: data.balanceEntries.filter((x) => x.id !== id) };
    next = clearLinkedFixedMarker(b, next);
    persist(next);
    const fx = b.linkedFixedId ? (data.fixedExpenses || []).find((x) => x.id === b.linkedFixedId) : null;
    showToast(fx?.autoPayDay && !(fx.totalMonths > 0) && !b.auto
      ? `삭제했어요 · ${fx.name}은 이번 달 '안 냄'으로 뒀어요. 해지했으면 기록 → 고정지출에서 지워 주세요`
      : "삭제했어요");
  };

  /*
    **입출금·이체·현금 인출도 내역에서 고친다**(2026-11-16, 사용자: "계좌이체나 현금인출 한 것도 내역에서 수정할 수 있게").
    - 이체는 두 줄(보낸 통장 출금 + 받은 통장 입금)이 transferId로 묶여 있다 → 금액·날짜는 두 줄을 같이, 적요는 누른 줄만.
      통장은 못 바꾼다(어느 쪽을 바꾸는지 헷갈린다 — 지우고 홈에서 다시).
    - 지출 기록에 딸린 출금·입금(현금 지출, 대리결제 정산)은 금액·종류를 여기서 못 바꾼다. 지출 쪽 금액과 갈라지면
      두 숫자 중 무엇이 맞는지 모르게 된다. 날짜·적요·통장은 고쳐도 된다.
    - 고정지출 처리로 이어진 출금은 날짜를 다른 달로 못 옮긴다(그 달 '완료' 표시가 이 기록을 가리킨다).
    - 은행 알림으로 들어온 기록도 고칠 수 있다. 잔액은 다음 은행 알림이 다시 맞춘다(bankSync).
    - 여유(게이지) 계산엔 원래 안 들어가는 기록이라 통장 잔액만 바뀐다.
  */
  const [balEditId, setBalEditId] = useState(null);
  const [balAmount, setBalAmount] = useState("");
  const [balType, setBalType] = useState("out");
  const [balDate, setBalDate] = useState("");
  const [balMemo, setBalMemo] = useState("");
  const [balAccountId, setBalAccountId] = useState("");
  useEffect(() => { setBalEditId(null); }, [timeScope, category, search]);
  const balLinkedExpense = (b) => (data.expenses || []).find((e) => e.linkedBalanceId === b.id || e.reimbursementBalanceId === b.id || e.settlementBalanceId === b.id);
  const startBalEdit = (b) => {
    setEditingId(null);
    setBalEditId(b.id);
    setBalAmount(String(b.amount));
    setBalType(b.type === "in" ? "in" : "out");
    setBalDate(b.date);
    setBalMemo(b.memo || "");
    setBalAccountId(data.accounts.some((a) => a.id === b.accountId) ? b.accountId : data.accounts[0]?.id || "");
  };
  const saveBalEdit = (b) => {
    const n = Number(balAmount);
    if (!n || n <= 0) return showToast("금액을 입력해주세요");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(balDate)) return showToast("날짜를 골라주세요");
    const linkedExp = balLinkedExpense(b);
    const lockAmount = !!linkedExp;
    if (lockAmount && n !== Number(b.amount)) return showToast("지출 기록에 딸린 출금이라 금액은 그 지출을 고치면 같이 바뀌어요");
    if (b.linkedFixedId && b.linkedFixedMonth && balDate.slice(0, 7) !== b.linkedFixedMonth) return showToast(`고정지출 ${b.linkedFixedMonth.slice(5)}월 처리 기록이라 다른 달로는 못 옮겨요`);
    const memo = balMemo.trim();
    const entries = (data.balanceEntries || []).map((x) => {
      if (x.id === b.id) {
        const out = { ...x, amount: n, date: balDate, memo, edited: true };
        if (!b.transferId && !lockAmount) out.type = balType;
        if (!b.transferId) out.accountId = balAccountId || x.accountId;
        return out;
      }
      if (b.transferId && x.transferId === b.transferId) return { ...x, amount: n, date: balDate, edited: true };   // 이체 짝도 같이
      return x;
    });
    persist({ ...data, balanceEntries: entries });
    setBalEditId(null);
    showToast(b.transferId ? "이체를 고쳤어요 · 양쪽 통장에 같이 반영됐어요" : "고쳤어요 · 통장 잔액에 바로 반영됐어요");
  };

  // 셀렉트 하나로 눈에 잘 안 띄지만 다크 배경에서도 읽히게 최소한의 스타일만 입힌 것 —
  // 원래 있던 카테고리/카드/통장 칩 버튼들을 이걸로 바꿔서 편집 폼 세로 길이를 크게 줄임.
  const editSelectSty = { flex: 1, background: "#fff", border: `1px solid ${T.paperLine}`, borderRadius: 10, padding: "10px 12px", color: T.ink, fontSize: 15, outline: "none" };

  const renderEditForm = (e) => (
    <div style={{ marginTop: 8, marginBottom: 8, background: T.mode === "dark" ? "#00000022" : "#00000008", borderRadius: 10, padding: 10 }}>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <MoneyInput value={editAmount} onChange={setEditAmount} />
        <select value={editPaymentMethod} disabled={e.isCardAdjustment} onChange={(ev) => setEditPaymentMethod(ev.target.value)}
          style={{ ...editSelectSty, flex: "0 0 84px", opacity: e.isCardAdjustment ? 0.6 : 1 }}>
          <option value="card">카드</option>
          <option value="cash">현금</option>
        </select>
      </div>
      {e.isCardAdjustment && (
        <div style={{ color: T.ink, fontSize: 12, marginTop: -4, marginBottom: 8 }}>
          정기결제 카드반영으로 생긴 항목이라 결제수단은 못 바꿔요. 금액·메모는 고칠 수 있어요.
        </div>
      )}
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <select value={editCategoryId} onChange={(ev) => setEditCategoryId(ev.target.value)} style={editSelectSty}>
          <option value="">미분류 (자동 입력)</option>
          {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {editPaymentMethod === "card" ? (
          <select value={editCardId} disabled={e.isCardAdjustment} onChange={(ev) => setEditCardId(ev.target.value)} style={{ ...editSelectSty, opacity: e.isCardAdjustment ? 0.6 : 1 }}>
            {data.cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        ) : data.accounts.length > 1 ? (
          <select value={editAccountId} onChange={(ev) => setEditAccountId(ev.target.value)} style={editSelectSty}>
            {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        ) : null}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <input type="date" value={editDate} onChange={(ev) => setEditDate(ev.target.value)} style={{ ...inputSty(T), flex: "0 0 132px", background: "#fff", color: T.ink, border: `1px solid ${T.paperLine}` }} />
        <input value={editMemo} onChange={(ev) => setEditMemo(ev.target.value)} placeholder="메모" aria-label="메모" style={{ ...inputSty(T), background: "#fff", color: T.ink, border: `1px solid ${T.paperLine}` }} />
      </div>

      {e.reimbursedAmount != null ? (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span style={{ color: T.good, fontSize: 13, fontWeight: 700 }}>정산받음 {fmtWon(e.reimbursedAmount)}</span>
          <button onClick={() => cancelReimburse(e)} style={{ background: "none", border: "none", cursor: "pointer", color: T.ink, fontSize: 12, textDecoration: "underline" }}>취소</button>
        </div>
      ) : !reimburseOpen ? (
        <button onClick={() => setReimburseOpen(true)}
          style={{ width: "100%", padding: "7px 0", borderRadius: 8, border: `1px dashed ${T.good}`, background: "transparent", color: T.good, fontSize: 13, fontWeight: 700, marginBottom: 8, cursor: "pointer" }}>
          미리정산하기
        </button>
      ) : (
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <MoneyInput value={reimburseInput} onChange={setReimburseInput} placeholder="받은 금액" />
          <button onClick={() => confirmReimburse(e)} style={{ ...primaryBtn(T), width: 60, background: T.good, color: T.mode === "dark" ? "#000000" : "#FFFFFF" }}>확인</button>
        </div>
      )}

      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button onClick={cancelEdit} style={{ flex: 1, padding: "9px 0", borderRadius: 8, border: `1px solid ${T.border}`, background: "transparent", color: T.ink, fontSize: 14, cursor: "pointer" }}>취소</button>
        <button onClick={() => saveEdit(e)} style={{ flex: 2, ...primaryBtn(T), padding: "9px 0" }}>저장</button>
        <button onClick={() => { if (remove(e.id)) setEditingId(null); }} aria-label="이 기록 삭제" style={{ background: "none", border: "none", cursor: "pointer", color: T.danger, width: 40, height: 40, marginInline: -8, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, }}><Trash2 size={18} aria-hidden="true" /></button>
      </div>
    </div>
  );

  const renderBalEditForm = (b) => {
    const linkedExp = balLinkedExpense(b);
    const pair = b.transferId ? (data.balanceEntries || []).find((x) => x.transferId === b.transferId && x.id !== b.id) : null;
    const pairName = pair ? data.accounts.find((a) => a.id === pair.accountId)?.name : null;
    const note = b.transferId
      ? `이체예요 — 금액·날짜는 ${pairName || "상대 통장"} 쪽 기록도 같이 바뀌어요. 통장을 바꾸려면 지우고 홈에서 다시 이체하세요.`
      : linkedExp ? "지출 기록에 딸린 거라 금액·종류는 그 지출에서 고쳐요. 날짜·적요·통장은 여기서 고쳐도 돼요."
      : b.linkedFixedId ? "고정지출 처리 기록이에요 — 같은 달 안에서만 날짜를 옮길 수 있어요."
      : b.auto ? "은행 알림으로 들어온 기록이에요. 잔액은 다음 은행 알림 때 다시 맞춰져요." : null;
    const lockType = !!b.transferId || !!linkedExp;
    return (
      <div style={{ marginTop: 8, marginBottom: 8, background: T.mode === "dark" ? "#00000022" : "#00000008", borderRadius: 10, padding: 10 }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <MoneyInput value={balAmount} onChange={setBalAmount} />
          <select value={balType} disabled={lockType} onChange={(ev) => setBalType(ev.target.value)} aria-label="입금·출금"
            style={{ ...editSelectSty, flex: "0 0 84px", opacity: lockType ? 0.6 : 1 }}>
            <option value="out">출금</option>
            <option value="in">입금</option>
          </select>
        </div>
        {!b.transferId && data.accounts.length > 1 && (
          <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            <select value={balAccountId} onChange={(ev) => setBalAccountId(ev.target.value)} aria-label="통장" style={editSelectSty}>
              {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        )}
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <input type="date" value={balDate} onChange={(ev) => setBalDate(ev.target.value)} aria-label="날짜" style={{ ...inputSty(T), flex: "0 0 132px", background: "#fff", color: T.ink, border: `1px solid ${T.paperLine}` }} />
          <input value={balMemo} onChange={(ev) => setBalMemo(ev.target.value)} placeholder="적요 (예: 현금 인출)" aria-label="적요" style={{ ...inputSty(T), background: "#fff", color: T.ink, border: `1px solid ${T.paperLine}` }} />
        </div>
        {note && <div style={{ color: T.inkMuted, fontSize: 12, marginBottom: 8 }}>{note}</div>}
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button onClick={() => setBalEditId(null)} style={{ flex: 1, padding: "9px 0", borderRadius: 8, border: `1px solid ${T.border}`, background: "transparent", color: T.ink, fontSize: 14, cursor: "pointer" }}>취소</button>
          <button onClick={() => saveBalEdit(b)} style={{ flex: 2, ...primaryBtn(T), padding: "9px 0" }}>저장</button>
        </div>
      </div>
    );
  };

  let totalsLine = null;
  if (category === "card") totalsLine = (
    <div style={{ marginBottom: 6 }}>
      <div style={{ color: T.goldSoft, fontSize: 14.5, fontWeight: 700 }}>카드값에 반영된 지출 합계 {fmtWon(cardListTotal)} · {cardListCount}건</div>
      {categoryInstalls.length > 0 && <div style={{ color: T.inkMuted, fontSize: 12, marginTop: 2 }}>할부 {categoryInstalls.length}건은 월 몫만 카드값·고정지출로 잡혀서 합계에서 뺐어요</div>}
      {reimbursedInView > 0 && <div style={{ color: T.good, fontSize: 12.5, fontWeight: 700, marginTop: 2 }}>정산받은 {fmtWon(reimbursedInView)}은 뺐어요</div>}
    </div>
  );
  else if (category === "receivable") totalsLine = <div style={{ color: T.goldSoft, fontSize: 14.5, fontWeight: 700, marginBottom: 6 }}>합계 {fmtWon(receivableTotal)} · {categoryReceivables.length}건</div>;
  else if (category === "balance") totalsLine = (
    <div style={{ fontSize: 14.5, fontWeight: 700, marginBottom: 6 }}>
      <span style={{ color: T.good }}>입금 합계 {fmtWon(balanceInTotal)}</span> · <span style={{ color: T.danger }}>출금 합계 {fmtWon(balanceOutTotal)}</span>
      {adjustCount > 0 && <div style={{ color: T.muted, fontSize: 12.5, fontWeight: 400, marginTop: 2 }}>잔액 맞춤 {adjustCount}건은 합계에서 뺐어요</div>}
    </div>
  );
  else totalsLine = (
    // totalSpent는 순수 지출(kind:"expense")만 더한 값인데, 예전엔 옆의 건수를
    // combined.length(대리결제·입출금까지 섞인 전체 표시 줄 수)로 보여줘서 "이 N건을
    // 더하면 이 금액"처럼 보이는 게 실제로는 성립 안 했음(예: 67건인데 그중 일부만
    // 지출 합계에 들어감) — 건수도 실제로 더해진 지출 개수로 맞춤.
    <div style={{ marginBottom: 6 }}>
      <div style={{ color: T.ink, fontSize: 16, fontWeight: 800 }}>총 지출 <span style={{ fontFamily: F.mono }}>{fmtWon(totalSpent)}</span> · {categoryExpenses.length}건</div>
      {reimbursedInView > 0 && <div style={{ color: T.good, fontSize: 12.5, fontWeight: 700, marginTop: 2 }}>정산받은 {fmtWon(reimbursedInView)}은 뺐어요</div>}
      {categoryInstalls.length > 0 && <div style={{ color: T.inkMuted, fontSize: 12, marginTop: 2 }}>할부 {categoryInstalls.length}건은 월 몫만 카드값·고정지출로 잡혀서 합계에서 뺐어요</div>}
    </div>
  );

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
        <h1 style={{ margin: 0, color: T.cream, fontFamily: F.display, fontSize: 22, fontWeight: 800 }}>내역</h1>
        {/* 좁은 화면(320px)에서 검색 버튼이 화면 밖으로 잘렸다 — 이제 '전체 흐름' 칸이 줄어든다 */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, maxWidth: "100%", minWidth: 0 }}>
          <div role="group" aria-label="기간" style={{ display: "flex", flexShrink: 0, gap: 5 }}>
            {[["cycle", "이번 달"], ["all", "전체"], ["range", "기간"]].map(([k, l]) => (
              <button key={k} onClick={() => setTimeScope(k)} aria-pressed={timeScope === k}
                style={{ border: timeScope === k ? "none" : `1px solid ${T.border}`, borderRadius: 999, padding: "0 13px", minHeight: 34, fontSize: 13.5, fontWeight: 700,
                  background: timeScope === k ? T.gold : T.bg2, color: timeScope === k ? T.onGold : T.muted, cursor: "pointer" }}>
                {l}
              </button>
            ))}
          </div>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="보기"
            style={{ flex: "1 1 auto", minWidth: 0, border: `1px solid ${T.border}`, borderRadius: 999, padding: "0 10px", minHeight: 34, fontSize: 13, fontWeight: 700, cursor: "pointer",
              background: category === "all" ? T.bg2 : T.gold, color: category === "all" ? T.muted : T.onGold }}>
            <option value="all">전체 흐름</option>
            <option value="card">카드</option>
            <option value="receivable">대리결제</option>
            <option value="balance">입출금</option>
            <option value="uncat">미분류만</option>
          </select>
          <button onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) setSearch(""); }}
            aria-label={searchOpen ? "검색 닫기" : "검색"} aria-expanded={searchOpen}
            style={{ flexShrink: 0, border: `1px solid ${T.border}`, borderRadius: "50%", width: 36, height: 36, cursor: "pointer", background: searchOpen ? T.gold : T.bg2, color: searchOpen ? T.onGold : T.muted, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Search size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {pIds.any && (
        <div role="group" aria-label="어느 돈" style={{ display: "flex", gap: 6, marginBottom: 12 }}>
          {[["mine", "내 돈"], ["pot", potTitle]].map(([k, l]) => (
            <button key={k} onClick={() => setSide(k)} aria-pressed={side === k}
              style={{ flex: 1, minWidth: 0, minHeight: 38, borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: "0 8px",
                border: side === k ? "none" : `1px solid ${T.border}`, background: side === k ? T.gold : T.bg2, color: side === k ? T.onGold : T.muted }}>
              {l}
            </button>
          ))}
        </div>
      )}

      {searchOpen && (
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="메모나 카테고리로 검색" aria-label="검색어" type="search" autoFocus
          style={{ ...inputSty(T), marginBottom: 14, fontSize: 16 }} />
      )}

      {timeScope === "range" && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
          <input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} aria-label="시작 날짜" style={{ ...inputSty(T), fontSize: 14, padding: "8px 10px" }} />
          <span aria-hidden="true" style={{ color: T.muted, fontSize: 13.5 }}>~</span>
          <input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} aria-label="끝 날짜" style={{ ...inputSty(T), fontSize: 14, padding: "8px 10px" }} />
        </div>
      )}

      <div role="group" aria-label="정렬" style={{ display: "flex", gap: 6, marginBottom: 14 }}>
        {[["date", "최신순"], ["amountDesc", "높은금액순"], ["amountAsc", "낮은금액순"]].map(([k, l]) => (
          <button key={k} onClick={() => setAmountSort(k)} aria-pressed={amountSort === k}
            style={{ border: amountSort === k ? "none" : `1px solid ${T.border}`, borderRadius: 999, padding: "0 13px", minHeight: 32, fontSize: 13, fontWeight: 700, cursor: "pointer",
              background: amountSort === k ? T.gold : T.bg2, color: amountSort === k ? T.onGold : T.muted }}>
            {l}
          </button>
        ))}
      </div>

      {category === "card" && (
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
            {ctx.cardTotals.map((c) => (
              <div key={c.id} style={{ ...paperCard(T), display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px" }}>
                <div>
                  <div style={{ color: T.inkMuted, fontSize: 14 }}>{c.name}</div>
                  <div style={{ color: T.ink, fontFamily: F.mono, fontSize: 18.5, fontWeight: 700 }}>{fmtWon(c.total)}</div>
                  {c.fixedPortion > 0 && <div style={{ color: T.goldSoft, fontSize: 13 }}>할부 {fmtWon(c.fixedPortion)} 포함</div>}
                </div>
              </div>
            ))}
          </div>
          {ctx.fixedCardActive.length > 0 && (
            <div style={{ background: T.bg2, border: `1px solid ${T.goldSoft}44`, borderRadius: 12, padding: "10px 12px", marginBottom: 12 }}>
              <div style={{ color: T.muted, fontSize: 14, marginBottom: 6 }}>카드별 정기결제(할부)</div>
              {ctx.fixedCardActive.map((f) => (
                <div key={f.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 15, color: T.cream, padding: "2px 0" }}>
                  <span>{f.name}{f.info.label ? ` · ${f.info.label}` : ""} · {data.cards.find((c) => c.id === (f.cardId || data.cards[0]?.id))?.name || "카드"}{f.info.isLast && <span style={{ color: T.warn, fontSize: 12, fontWeight: 700, marginLeft: 4 }}>마지막</span>}</span>
                  <span style={{ fontFamily: F.mono, color: T.muted }}>{fmtWon(f.info.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {combined.length === 0 ? (
        <div style={{ ...paperCard(T), textAlign: "center", color: T.muted, padding: "30px 14px" }}>기록이 없어요.</div>
      ) : (
        <div style={paperCard(T)}>
          {totalsLine}
          {/*
            **날짜는 줄마다가 아니라 묶음 머리글에**(2026-09-21). 같은 날 여러 건이면 "2026-09-17"이
            똑같이 몇 줄씩 반복돼서, 눈이 날짜를 읽느라 정작 무엇을 썼는지를 못 봤다. 날짜로 묶고
            그날 지출 합계를 옆에 적는다. 금액순으로 볼 땐 날짜가 섞이므로 예전처럼 줄마다 적는다.
          */}
          {feed.map(({ kind, item }, i) => {
            const newDay = grouped && (i === 0 || feed[i - 1].item.date !== item.date);
            const head = newDay ? <DayHead T={T} date={item.date} total={dayTotals[item.date] || 0} first={i === 0} /> : null;
            const dateNode = grouped ? null : <div style={rowDate(T)}>{item.date}</div>;
            const balRow = (b, dn) => (
              <div key={b.id}>
                <BalanceRow b={b} dateNode={dn} accountName={data.accounts.length > 1 ? data.accounts.find((a) => a.id === (b.accountId || data.accounts[0]?.id))?.name : null} onDelete={() => removeBalance(b.id)}
                  onEdit={b.isAdjustment ? null : () => (balEditId === b.id ? setBalEditId(null) : startBalEdit(b))}
                  cat={catMap[b.categoryId]} categories={data.categories} onPickCat={b.isAdjustment ? null : (id) => setBalCat(b, id)} />
                {balEditId === b.id && renderBalEditForm(b)}
              </div>
            );
            if (kind === "smallin") {
              const sum = item.rows.reduce((s, b) => s + Number(b.amount), 0);
              const first = item.rows[item.rows.length - 1].date, last = item.rows[0].date;
              const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
              return (
                <div key="smallin">
                  {head}
                  <button onClick={() => setShowSmallIn(!showSmallIn)} aria-expanded={showSmallIn}
                    style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "11px 0", background: "none", border: "none", borderBottom: `1px solid ${T.paperLine}`, textAlign: "left", cursor: "pointer", fontFamily: "inherit", color: "inherit" }}>
                    <CatBadge name="이자" color={T.good} icon={ArrowDownLeft} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ color: T.ink, fontSize: 15, fontWeight: 700 }}>작은 입금 {item.rows.length}건 (이자 등)</div>
                      <div style={{ color: T.inkMuted, fontSize: 12, marginTop: 2 }}>50원 이하 · {first === last ? md(last) : `${md(first)}~${md(last)}`} · {showSmallIn ? "접기" : "눌러서 펼치기"}</div>
                    </div>
                    <div style={{ color: T.good, fontFamily: F.mono, fontVariantNumeric: "tabular-nums", fontWeight: 700, fontSize: 15.5, whiteSpace: "nowrap" }}>+{fmtWon(sum)}</div>
                  </button>
                  {showSmallIn && <div style={{ paddingLeft: 12 }}>{item.rows.map((b) => balRow(b, <div style={rowDate(T)}>{b.date}</div>))}</div>}
                </div>
              );
            }
            if (kind === "balance") {
              return (
                <div key={item.id}>
                  {head}
                  {balRow(item, dateNode)}
                </div>
              );
            }
            if (kind === "installment") {
              return (
                <div key={item.id}>
                  {head}
                  <InstallmentRow f={item} dateNode={dateNode}
                    card={data.cards.find((c) => c.id === (item.cardId || data.cards[0]?.id))} />
                </div>
              );
            }
            if (kind === "receivable") {
              return (
                <div key={item.id}>
                  {head}
                  <ReceivableRow ctx={ctx} e={item} cat={catMap[item.categoryId]} dateNode={dateNode} onDelete={() => remove(item.id)} />
                </div>
              );
            }
            return (
              <div key={item.id}>
                {head}
                <LedgerRow e={item} cat={catMap[item.categoryId]} dateNode={dateNode}
                  methodLabel={(item.paymentMethod || "cash") === "card" ? (data.cards.find((c) => c.id === (item.cardId || data.cards[0]?.id))?.name || "카드") : "현금"}
                  methodColor={(item.paymentMethod || "cash") === "card" ? T.gold : T.good}
                  onEdit={() => startEdit(item)}
                  categories={data.categories} onPickCat={(id) => { if (editingId === item.id) setEditingId(null); setCat(item,data.categories.find((c) => c.id === id) || null); }} />
                {category === "uncat" && !catMap[item.categoryId] && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "2px 0 12px 48px" }}>
                    {data.categories.map((c) => (
                      <button key={c.id} onClick={() => setCat(item, c)}
                        style={{ minHeight: 34, padding: "0 12px", borderRadius: 999, border: `1px solid ${T.border}`, background: T.bg2, color: T.cream, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
                {editingId === item.id && renderEditForm(item)}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
