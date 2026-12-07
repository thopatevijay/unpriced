"use client";
// The fix list (docs/design/screens/fix-list.md): the tier filter, the rows (value at stake, largest first; needs
// review rows grouped by reason when that filter is on), "Show 50 more", and the collapsed spam row. Data and
// URL state come from FixPage; this component only renders them.
import { useState } from "react";
import { Icon } from "@/app/_components/Icon";
import { t } from "@/app/lib/messages";
import type { Fiat } from "@/core/pricing/currencies";
import { PRICE_TIERS, type PriceTier } from "@/core/pricing/types";
import type { EventResponse, FixSummary } from "@/core/scans/api-schemas";
import { groupByReason, reasonIcon, reasonText, TIER_ICON, TIER_TEXT, tierLabel } from "./fix-view";
import { FixRows } from "./FixRows";
import { useFixEvents } from "./use-scan";

interface FilterProps {
  summary: FixSummary;
  tiers: PriceTier[];
  reason: string | null;
  onTiers: (tiers: PriceTier[]) => void;
  /** M3-05: the "Only my Koinly errors" toggle, when a Koinly file was added; while on, no tier button is pressed. */
  koinly?: { on: boolean; count: number; onToggle: () => void } | null;
}

export function TierFilter({ summary, tiers, reason, onTiers, koinly }: FilterProps) {
  const present = PRICE_TIERS.filter((tier) => (summary.tiers[tier] ?? 0) > 0);
  const toggle = (tier: PriceTier) => onTiers(tiers.includes(tier) ? tiers.filter((x) => x !== tier) : [...tiers, tier]);
  const base = "inline-flex min-h-target items-center gap-1.5 rounded-sm border px-3 text-sm text-ink md:min-h-target-dense";
  const on = "border-ink bg-sunken font-semibold";
  const off = "border-line-strong bg-surface";
  const koinlyOn = koinly?.on ?? false;
  const allOn = tiers.length === 0 && !reason && !koinlyOn;
  return (
    <div role="group" aria-labelledby="tier-filter-label" className="grid gap-2">
      <span id="tier-filter-label" className="text-sm font-semibold">
        {t("fixList.filter.label")}
      </span>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={allOn} onClick={() => onTiers([])} className={`${base} ${allOn ? on : off}`}>
          {t("fixList.filter.button", { label: t("fixList.filter.all"), count: summary.events })}
        </button>
        {present.map((tier) => (
          <button
            key={tier}
            type="button"
            aria-pressed={!koinlyOn && tiers.includes(tier)}
            onClick={() => toggle(tier)}
            className={`${base} ${!koinlyOn && tiers.includes(tier) ? on : off}`}
            data-testid={`tier-filter-${tier}`}
          >
            <span className={TIER_TEXT[tier]}>
              <Icon name={TIER_ICON[tier]} />
            </span>
            {t("fixList.filter.button", { label: tierLabel(tier), count: summary.tiers[tier] ?? 0 })}
          </button>
        ))}
        {koinly ? (
          <button type="button" aria-pressed={koinlyOn} onClick={koinly.onToggle} className={`${base} ${koinlyOn ? on : off}`} data-testid="koinly-filter">
            <Icon name="status-success" />
            {t("fixList.filter.button", { label: t("koinlyFile.filter"), count: koinly.count })}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** How many events the current filter shows (from the summary, so it counts every page, not just loaded ones). */
export function shownCount(summary: FixSummary, tiers: PriceTier[], reason: string | null): number {
  if (reason) return summary.reasons[reason] ?? 0;
  if (tiers.length === 0) return summary.events;
  return tiers.reduce((a, tier) => a + (summary.tiers[tier] ?? 0), 0);
}

function ReasonGroups({ events, summary, ...rows }: { events: EventResponse[]; summary: FixSummary; fiat: Fiat; onOpen: (legId: number) => void; marked?: ReadonlySet<string>; markedRef?: ReadonlySet<string> }) {
  return (
    <div className="grid gap-6">
      {groupByReason(events).map((g) => {
        const text = reasonText(g.reason);
        return (
          <section key={g.reason} aria-labelledby={`group-${g.reason}`} className="grid gap-2" data-testid={`reason-group-${g.reason}`}>
            <h3 id={`group-${g.reason}`} className="flex items-center gap-2 text-base font-semibold">
              <span className="text-tier-needs-review">
                <Icon name={reasonIcon(g.reason)} />
              </span>
              {t("fixList.group", { label: text.label, count: summary.reasons[g.reason] ?? g.events.length })}
            </h3>
            <p className="max-w-measure text-sm text-ink-muted">{text.explain}</p>
            <FixRows events={g.events} focusIndex={null} {...rows} />
          </section>
        );
      })}
    </div>
  );
}

interface ListProps {
  events: EventResponse[];
  summary: FixSummary;
  fiat: Fiat;
  tiers: PriceTier[];
  reason: string | null;
  focusIndex: number | null;
  onOpen: (legId: number) => void;
  onClear: () => void;
  /** Events a Koinly row matched (M3-05), marked in the rows. */
  marked?: ReadonlySet<string>;
  markedRef?: ReadonlySet<string>;
}

export function FixListBody({ events, summary, fiat, tiers, reason, focusIndex, onOpen, onClear, marked, markedRef }: ListProps) {
  if (events.length === 0) {
    return (
      <div className="grid justify-items-start gap-2 rounded-md border border-line bg-surface p-4" data-testid="fix-empty-filter">
        <p>{t("fixList.empty.filter")}</p>
        <p className="text-sm text-ink-muted" data-testid="fix-empty-filter-active">
          {t("fixList.empty.filterActive", { filter: reason ? reasonText(reason).label : tiers.map(tierLabel).join(", ") })}
        </p>
        <button type="button" onClick={onClear} className="inline-flex min-h-target items-center text-link underline underline-offset-2">
          {t("fixList.empty.clearFilter")}
        </button>
      </div>
    );
  }
  const grouped = reason !== null || (tiers.length === 1 && tiers[0] === "needs_review");
  if (grouped) return <ReasonGroups events={events} summary={summary} fiat={fiat} onOpen={onOpen} marked={marked} markedRef={markedRef} />;
  return <FixRows events={events} fiat={fiat} focusIndex={focusIndex} onOpen={onOpen} marked={marked} markedRef={markedRef} />;
}

/** "{count} spam tokens hidden. Show": expanded, the spam events with no values. */
export function SpamRow({ id, count, open, onToggle }: { id: string; count: number; open: boolean; onToggle: () => void }) {
  const spam = useFixEvents(id, { view: "spam", fiat: "usd" }, open);
  if (count === 0) return null;
  const rows = open ? (spam.data?.pages.flatMap((p) => p.events) ?? []) : [];
  return (
    <section aria-labelledby="spam-title" className="grid gap-2" data-testid="spam-section">
      <p className="flex flex-wrap items-center gap-x-2">
        <span id="spam-title" data-testid="spam-count">
          {t("fixList.spam.collapsed", { count })}
        </span>
        <button type="button" aria-expanded={open} aria-controls="spam-list" onClick={onToggle} className="inline-flex min-h-target items-center text-link underline underline-offset-2 md:min-h-target-dense">
          {open ? t("fixList.spam.hide") : t("fixList.spam.show")}
        </button>
      </p>
      <div id="spam-list" hidden={!open}>
        {open && spam.isPending ? <p className="text-ink-muted">{t("fixList.loading.rows")}</p> : null}
        {rows.length > 0 ? <FixRows events={rows} fiat="usd" focusIndex={null} onOpen={() => undefined} spam /> : null}
        {open && spam.hasNextPage ? (
          <button type="button" onClick={() => void spam.fetchNextPage()} className="mt-2 inline-flex min-h-target items-center rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink">
            {t("fixList.more")}
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** "Show 50 more" with its loading label; focus moves to the first new row (FixRows `focusIndex`). */
export function MoreButton({ loading, onMore }: { loading: boolean; onMore: () => void }) {
  return (
    <button
      type="button"
      onClick={onMore}
      disabled={loading}
      aria-busy={loading}
      className="inline-flex min-h-target items-center justify-center justify-self-start rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink disabled:opacity-60"
    >
      {loading ? t("fixList.loadingMore") : t("fixList.more")}
    </button>
  );
}

export function useSpamOpen(): [boolean, () => void, () => void] {
  const [open, setOpen] = useState(false);
  return [open, () => setOpen((o) => !o), () => setOpen(true)];
}
