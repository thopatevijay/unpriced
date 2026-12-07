// Building blocks of the receipt (receipt-drawer.md): item rows as a <dl> (label left, value right; long values
// wrap), titled sections, and external links that say they open a new tab.
import type { ReactNode } from "react";
import { Icon } from "@/app/_components/Icon";
import { unitPriceParts } from "@/app/lib/format";
import { t } from "@/app/lib/messages";

export function Rows({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1 text-sm">{children}</dl>;
}

export function Row({ label, children, left = false }: { label: string; children: ReactNode; left?: boolean }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd className={`min-w-0 [overflow-wrap:anywhere] ${left ? "text-left" : "text-right"}`}>{children}</dd>
    </>
  );
}

export function Section({ id, heading, children }: { id: string; heading: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-2">
      <h3 id={id} className="text-base font-semibold">
        {heading}
      </h3>
      {children}
    </section>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-target items-center gap-2 md:min-h-target-dense">
      {children}
      <Icon name="external" />
      <span className="sr-only">{t("common.newTab")}</span>
    </a>
  );
}

/**
 * Text carrying a unit price (README §9). A very small price shows compact, `$0.0₈3964`; its full value is the tooltip
 * and what a screen reader reads (the compact form would be read digit by digit).
 */
export function PricedText({ value, fiat, render }: { value: string; fiat: string; render: (price: string) => string }) {
  const p = unitPriceParts(value, fiat);
  if (!p.compact) return <>{render(p.text)}</>;
  return (
    <>
      <span aria-hidden="true" title={render(p.full)} data-testid="compact-price">
        {render(p.text)}
      </span>
      <span className="sr-only">{render(p.full)}</span>
    </>
  );
}
