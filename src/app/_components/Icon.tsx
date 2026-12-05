// The design system's 16 px line icons (docs/design/specimen.html), plus the four state icons M1-04 left
// to M1-05: queued (three dots), pricing (price tag), recording (folder), paused (two bars).
// Decorative by default: every icon sits next to a text label, so status is never the icon alone.
import type { ReactNode } from "react";

const PATHS = {
  "status-success": (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M5.25 8.25l1.9 1.9 3.6-3.9" />
    </>
  ),
  "status-warning": (
    <>
      <path d="M8 1.75l6.5 11.5h-13z" />
      <path d="M8 6v3.25" />
      <circle cx="8" cy="11.25" r=".55" fill="currentColor" />
    </>
  ),
  "status-cut": (
    <>
      <path d="M1.5 8h8.5M12.5 3.5v9" />
      <path d="M7.5 5.5L10 8l-2.5 2.5" />
    </>
  ),
  "status-error": (
    <>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5" />
    </>
  ),
  "state-queued": (
    <>
      <circle cx="3.5" cy="8" r="1.1" fill="currentColor" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.1" fill="currentColor" />
    </>
  ),
  "state-reading": (
    <>
      <rect x="3" y="1.75" width="10" height="12.5" rx="1" />
      <path d="M5.5 5h5M5.5 8h5M5.5 11h3" />
    </>
  ),
  "state-pricing": (
    <>
      <path d="M8.5 2.25h5.25V7.5l-6.5 6.5-5.25-5.25z" />
      <circle cx="10.75" cy="5.25" r="1" />
    </>
  ),
  "state-recording": <path d="M1.75 4.25a1 1 0 0 1 1-1h3.5l1.5 1.75h5.5a1 1 0 0 1 1 1v6.75a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z" />,
  "state-paused": <path d="M5.75 3.5v9M10.25 3.5v9" />,
  "step-next": <circle cx="8" cy="8" r="5.75" />,
  "tier-candle": (
    <>
      <path d="M8 1.5v3M8 11.5v3" />
      <rect x="5.25" y="4.5" width="5.5" height="7" rx="0.75" fill="currentColor" />
    </>
  ),
  device: (
    <>
      <rect x="2" y="3" width="12" height="8" rx="1" />
      <path d="M5.5 13.5h5M8 11v2.5" />
    </>
  ),
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1" />
      <path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
    </>
  ),
  external: <path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />,
  "own-fill": <circle cx="8" cy="8" r="5.5" fill="currentColor" stroke="none" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "", label }: { name: IconName; className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`inline-block shrink-0 ${className}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
