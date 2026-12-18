export function ConnectPhonePanel() {
  return (
    <div style={{ marginTop: 18, padding: 16, border: "1px solid var(--border)", borderRadius: 14, background: "var(--bg-elev)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ color: "var(--text)", fontWeight: 700, fontSize: 15 }}>Connect phone</div>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#d97757", background: "rgba(217,119,87,0.14)", border: "1px solid rgba(217,119,87,0.25)", padding: "3px 8px", borderRadius: 999 }}>Coming soon</span>
          </div>
          <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>
            Phone pairing is coming soon. You’ll be able to scan a QR code and use Spyro from your phone on the same Wi‑Fi.
          </div>
          <div style={{ color: "var(--text-faint)", fontSize: 12, marginTop: 10 }}>
            Planned: secure QR pairing, device approval, and remote preview/control.
          </div>
        </div>
      </div>
    </div>
  );
}
