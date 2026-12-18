/**
 * The Spyro mark — a stylised dragon head.
 * Inherits `currentColor`, so it picks up the theme accent.
 */
export function DragonMark({ size = 20, animated = false }: { size?: number; animated?: boolean }) {
  return (
    <span className={`dragon-mark${animated ? " animated" : ""}`} style={{ width: size, height: size, display: "inline-grid", placeItems: "center" }} aria-label="Spyro dragon" role="img">
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
      >
        <defs>
          <linearGradient id="dragonGrad" x1="6" y1="4" x2="28" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
            <stop offset="100%" stopColor="currentColor" stopOpacity=".55" />
          </linearGradient>
        </defs>
        <path d="M28.5 13.2 22 11.1 16.2 10 18.6 3.6 13 9.1 8 11.2 6 17.4 10 20.6 18 19.4 24.4 17.2Z" fill="url(#dragonGrad)" />
        <path d="M22 11.1 16.2 10 18.6 3.6 13 9.1 8 11.2 9.4 13.2 14.2 11.4 17.8 8.2 16.8 11.8 22.6 13Z" fill="currentColor" opacity=".28" />
        <circle cx="19.3" cy="12.4" r="1.15" fill="var(--bg, #1f1e1d)" />
        <circle cx="25.4" cy="13.6" r="0.7" fill="var(--bg, #1f1e1d)" opacity="0.75" />
      </svg>
    </span>
  );
}