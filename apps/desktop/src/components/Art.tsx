// Original artwork drawn for TabKeeper: the app mark, tray icons and the empty-state illustration.
// The mark is three fanned browser tabs with a rewind arc: history you can step back through.

/** Tab shape: a card with a tab ear on its top-left edge. */
function tabPath(x: number, y: number, w: number, h: number, r: number) {
  const ear = w * 0.42;
  const eh = h * 0.2;
  return `M${x + r} ${y} H${x + ear - r * 0.6} Q${x + ear} ${y} ${x + ear + r * 0.6} ${y + eh * 0.6} L${x + ear + r} ${y + eh} H${x + w - r} Q${x + w} ${y + eh} ${x + w} ${y + eh + r} V${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} H${x + r} Q${x} ${y + h} ${x} ${y + h - r} V${y + r} Q${x} ${y} ${x + r} ${y} Z`;
}

export function Mark({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="tk-front" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#b9adff" />
          <stop offset="1" stopColor="#6c5ce7" />
        </linearGradient>
      </defs>
      {/* Three fanned browser windows, each with a tab strip; a counter-clockwise rewind arrow. */}
      <rect x="22" y="8" width="36" height="28" rx="6" fill="#6c5ce7" opacity="0.3"/>
      <rect x="15" y="15" width="38" height="30" rx="6" fill="#8b7cff" opacity="0.55"/>
      <rect x="7" y="22" width="42" height="35" rx="7" fill="url(#tk-front)"/>
      <path d="M7 29 V28.5 Q7 22 13.5 22 H42.5 Q49 22 49 28.5 V29 Z" fill="#000" opacity="0.18"/>
      <rect x="11" y="24.2" width="15" height="4.8" rx="2.2" fill="#fff" opacity="0.85"/>
      <g transform="translate(56 0) scale(-1 1)"><path d="M31.75 37.5 A7.5 7.5 0 1 0 34.1 46.2" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round"/>
      <path d="M30.2 33.2 L36.2 36.1 L30.8 40.4 Z" fill="#fff"/></g>
    </svg>
  );
}

/** Full app icon (also exported to src-tauri/icons via assets/app-icon.svg). */
export function AppIcon({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="tk-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2a2550" />
          <stop offset="1" stopColor="#0d0c18" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#tk-bg)" />
      <rect x="2.5" y="2.5" width="59" height="59" rx="13.5" fill="none" stroke="#fff" strokeOpacity="0.12" />
      <g transform="translate(4 3) scale(0.88)">
        <Mark size={64} />
      </g>
    </svg>
  );
}

/**
 * Tray icon. `template` is the macOS menu-bar version: a single color with alpha only, so the OS
 * can tint it for light and dark menu bars. `badge` adds a dot when a recovery is waiting.
 */
export function TrayIcon({ template = false, badge = false, size = 22 }: { template?: boolean; badge?: boolean; size?: number }) {
  const ink = template ? "#000" : "#a092ff";
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
      <path d={tabPath(5, 3, 14, 11, 2)} fill={ink} opacity={template ? 0.45 : 0.5} />
      <path d={tabPath(2, 7, 15, 12, 2.4)} fill={template ? "none" : ink} stroke={template ? ink : "none"} strokeWidth="1.6" />
      <path d="M11.3 16.4 A3.2 3.2 0 1 1 12.1 13.2" fill="none" stroke={template ? ink : "#14121f"} strokeWidth="1.4" strokeLinecap="round" />
      {badge && <circle cx="18" cy="5" r="3.4" fill={template ? "#000" : "#ff7585"} stroke={template ? "none" : "#14121f"} strokeWidth="1" />}
    </svg>
  );
}

/** Empty state: a cleared desk with one ghost tab and a dotted timeline. */
export function EmptyIllustration({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 150" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="tk-empty" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgb(var(--accent))" stopOpacity="0.35" />
          <stop offset="1" stopColor="rgb(var(--accent))" stopOpacity="0.05" />
        </linearGradient>
      </defs>
      <path d={tabPath(60, 22, 120, 76, 10)} fill="url(#tk-empty)" stroke="rgb(var(--accent))" strokeOpacity="0.6" strokeDasharray="5 5" />
      <rect x="76" y="56" width="70" height="7" rx="3.5" fill="rgb(var(--fg))" opacity="0.18" />
      <rect x="76" y="70" width="46" height="7" rx="3.5" fill="rgb(var(--fg))" opacity="0.12" />
      <line x1="20" y1="124" x2="220" y2="124" stroke="rgb(var(--fg))" strokeOpacity="0.2" strokeDasharray="2 6" strokeLinecap="round" />
      {[40, 70, 100, 130, 160, 190].map((x, i) => (
        <rect key={x} x={x} y={124 - (i === 5 ? 14 : 6 + (i % 3) * 3)} width="3" height={i === 5 ? 14 : 6 + (i % 3) * 3} rx="1.5" fill={i === 5 ? "rgb(var(--accent))" : "rgb(var(--fg))"} opacity={i === 5 ? 1 : 0.3} />
      ))}
    </svg>
  );
}
