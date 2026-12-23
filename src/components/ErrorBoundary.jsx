import React from "react";
import { DARK, F, primaryBtn } from "../lib/theme";
import { STORAGE_KEY } from "../lib/constants";
import { inNativeApp, listBackups, readBackup } from "../lib/native";

/*
  화면을 그리다 난 오류를 여기서 받는다 — 하얀 화면 대신 안내가 뜬다. 휴대폰에 저장된 기록은 건드리지 않는다.

  **기록 자체를 못 읽을 때도 여기로 온다**(2026-12-23, App.jsx loadError). 새로고침으로 안 되면 설정에도 못 들어가므로, 껍데기가 날마다 남긴
  백업으로 되돌리는 길을 여기 둔다. 되돌리기 전 원본은 다른 칸(passbook-broken)에 남긴다 — 나중에라도 살릴 수 있게.
*/
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, backups: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error("App crashed:", error, info);
  }
  restore(name) {
    const day = (String(name).match(/\d{4}-\d{2}-\d{2}/) || [name])[0];
    const parsed = readBackup(name);
    if (!parsed) { window.alert("백업 파일을 읽지 못했어요. 다른 날짜로 해 보세요."); return; }
    if (!window.confirm(`${day} 백업(지출 기록 ${Array.isArray(parsed.expenses) ? parsed.expenses.length : 0}건)으로 되돌릴까요?\n그 뒤에 적은 것은 빠져요.`)) return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) localStorage.setItem("passbook-broken", raw);
    } catch { /* 자리가 없으면 원본 보관은 건너뛴다 */ }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
    window.location.reload();
  }
  render() {
    if (!this.state.error) return this.props.children;
    const T = DARK;
    const { backups } = this.state;
    return (
      <div style={{ background: T.bg, minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", fontFamily: F.body, padding: 24, textAlign: "center" }}>
        <div style={{ color: T.cream, fontFamily: F.display, fontSize: 18, fontWeight: 700, marginBottom: 10 }}>문제가 생겼어요</div>
        <div style={{ color: T.muted, fontSize: 14.5, lineHeight: 1.6, marginBottom: 24 }}>
          화면을 표시하는 중 오류가 발생했어요.<br />기록해둔 데이터는 그대로 남아있어요.
        </div>
        <button onClick={() => window.location.reload()} style={{ ...primaryBtn(T), padding: "12px 26px", width: "auto" }}>새로고침</button>
        {inNativeApp() && !backups && (
          <button onClick={() => this.setState({ backups: listBackups().slice(0, 7) })}
            style={{ marginTop: 18, minHeight: 44, background: "none", border: "none", color: T.muted, fontSize: 13.5, textDecoration: "underline", cursor: "pointer" }}>
            새로고침해도 계속 이 화면이면 — 백업으로 되돌리기
          </button>
        )}
        {backups && (
          <div style={{ marginTop: 18, width: "100%", maxWidth: 320 }}>
            {backups.length === 0 && <div style={{ color: T.muted, fontSize: 13.5 }}>휴대폰에 저장된 백업이 없어요.</div>}
            {backups.map((b) => (
              <button key={b.name} onClick={() => this.restore(b.name)}
                style={{ width: "100%", minHeight: 44, marginTop: 6, borderRadius: 10, border: `1px solid ${T.border}`, background: "transparent", color: T.cream, fontSize: 14.5, cursor: "pointer" }}>
                {(String(b.name).match(/\d{4}-\d{2}-\d{2}/) || [b.name])[0]} 상태로
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }
}
