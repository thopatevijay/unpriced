"use client";
// ReceiptDrawer (docs/design/screens/receipt-drawer.md): a client island over the fix list. A full-screen sheet
// at 375, a 34 rem side sheet over a scrim from 768. role="dialog" + aria-modal; the page behind is inert; focus
// goes to the title, Tab stays inside, Escape / the close button / a scrim click close it, and the caller returns
// focus to the row's button. The URL keeps `?receipt=<legId>`, so the receipt can be shared and reloaded.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/app/_components/Icon";
import { t } from "@/app/lib/messages";
import type { Fiat } from "@/core/pricing/currencies";
import type { PriceTier } from "@/core/pricing/types";
import { ReceiptNotFoundError } from "./api";
import { FxLabel } from "./CurrencySwitch";
import { ReceiptBody } from "./ReceiptBody";
import { TierBadge } from "./TierBadge";
import { useLegReceipt } from "./use-scan";

interface Props {
  scanId: string;
  legId: number;
  fiat: Fiat;
  /** The row's tier, shown in the header while the receipt loads. */
  rowTier: PriceTier | null;
  onClose: () => void;
}

const FOCUSABLE = 'a[href], button:not([disabled]), select, input, textarea, [tabindex]:not([tabindex="-1"])';

/** Mounts a host at the end of <body>, marks everything else inert and stops the page scrolling behind. */
function useModalHost(): HTMLElement {
  // The drawer mounts only in the browser, after the list has loaded, so `document` exists here.
  const [host] = useState(() => document.createElement("div"));
  useEffect(() => {
    document.body.appendChild(host);
    const others = [...document.body.children].filter((c) => c !== host && !c.hasAttribute("inert"));
    for (const c of others) c.setAttribute("inert", "");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      for (const c of others) c.removeAttribute("inert");
      document.body.style.overflow = overflow;
      host.remove();
    };
  }, [host]);
  return host;
}

function trapTab(e: KeyboardEvent<HTMLDivElement>, panel: HTMLDivElement | null) {
  if (e.key !== "Tab" || !panel) return;
  const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !panel.contains(active) || active === panel.querySelector("#receipt-title"))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

function CopyLink() {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={copy} className="inline-flex min-h-target items-center rounded-sm border border-line-strong bg-secondary px-3 font-semibold text-ink md:min-h-target-dense">
        {t("receipt.copyLink")}
      </button>
      <span role="status" aria-live="polite" className="text-sm">
        {copied ? t("receipt.copied") : ""}
      </span>
    </span>
  );
}

function Body({ scanId, legId, fiat, onClose }: Omit<Props, "rowTier">): ReactNode {
  const q = useLegReceipt(scanId, legId, fiat);
  if (q.isPending) {
    return (
      <div className="grid gap-4" aria-busy="true">
        {["receipt.section.yourTransaction.heading", "receipt.section.reference.heading", "receipt.section.why.heading"].map((k) => (
          <section key={k} className="grid gap-1">
            <h3 className="text-base font-semibold">{t(k)}</h3>
            <p className="text-sm text-ink-muted">{t("receipt.loading")}</p>
          </section>
        ))}
      </div>
    );
  }
  if (q.isError) {
    const missing = q.error instanceof ReceiptNotFoundError;
    return (
      <div role="alert" className="grid justify-items-start gap-2" data-testid={missing ? "receipt-not-found" : "receipt-error"}>
        <p>{missing ? t("receipt.error.notFound") : t("receipt.error.load")}</p>
        <button type="button" onClick={() => (missing ? onClose() : void q.refetch())} className="inline-flex min-h-target items-center rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink">
          {missing ? t("receipt.close") : t("fixList.error.retry")}
        </button>
      </div>
    );
  }
  const event = q.data.events[0];
  if (!event || !q.data.receipt) return null;
  return <ReceiptBody event={event} receipt={q.data.receipt} fiat={fiat} />;
}

function Header({ tier, tierId, onClose }: { tier: PriceTier | null; tierId: string | null; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-3 pb-4">
      <div className="grid gap-1">
        <h2 id="receipt-title" tabIndex={-1} className="font-serif text-xl outline-none focus-visible:outline-2">
          {t("receipt.title")}
        </h2>
        {tier ? (
          <span className="flex flex-wrap items-center gap-2">
            <TierBadge tier={tier} testId="receipt-tier" />
            {tierId ? <code className="font-mono text-sm text-ink-muted">{tierId}</code> : null}
          </span>
        ) : null}
      </div>
      <button type="button" onClick={onClose} aria-label={t("receipt.close")} className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm border border-line-strong bg-surface text-ink">
        <Icon name="close" className="size-5" />
      </button>
    </div>
  );
}

export function ReceiptDrawer({ scanId, legId, fiat, rowTier, onClose }: Props) {
  const host = useModalHost();
  const panel = useRef<HTMLDivElement>(null);
  const q = useLegReceipt(scanId, legId, fiat);
  const leg = q.data?.events[0]?.legs.find((l) => l.id === legId);
  const tier = leg?.price?.tier ?? rowTier;
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("#receipt-title")?.focus();
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-40" data-testid="receipt-drawer-root">
      <div className="absolute inset-0 bg-scrim lg:opacity-70" onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-title"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else trapTab(e, panel.current);
        }}
        className="drawer-in absolute inset-0 flex flex-col text-ink md:inset-y-0 md:right-0 md:left-auto md:w-drawer md:max-w-full"
        data-testid="receipt-drawer"
      >
        <div className="receipt-perf shrink-0" aria-hidden="true" />
        <div className="flex min-h-0 flex-1 flex-col bg-surface shadow-drawer">
        <Header tier={tier ?? null} tierId={leg?.price?.tier ?? null} onClose={onClose} />
        <div className="grid flex-1 content-start gap-6 overflow-y-auto px-5 py-4 [scroll-padding-bottom:5rem]">
          <Body scanId={scanId} legId={legId} fiat={fiat} onClose={onClose} />
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line bg-surface px-5 py-3 text-sm text-ink-muted">
          <a href="https://www.coingecko.com/en/api" className="text-ink-muted underline underline-offset-2" data-testid="receipt-attribution">
            {t("attribution.text")}
          </a>
          <FxLabel fiat={fiat} />
          {q.isSuccess ? <CopyLink /> : null}
        </div>
        </div>
      </div>
    </div>,
    host,
  );
}
