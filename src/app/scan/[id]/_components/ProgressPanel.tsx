"use client";
// The progress panel (scan-progress.md): ScanStateLine, the counters with a bar, StepList and UpdatedAgo.
// One polite live region announces state changes and each 25% of the read counter, never every poll.
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/app/_components/Icon";
import { t } from "@/app/lib/messages";
import type { ScanStatusResponse } from "@/core/scans/api-schemas";
import { formatCount } from "@/app/lib/format";
import { pricedCounter, quarterPercent, STATE_ICON, STEPS, stepStates, txCounter, type PricedCounter, type StepState } from "./view-model";

const STATE_TONE: Partial<Record<ScanStatusResponse["status"], string>> = {
  complete: "text-success",
  partial: "text-warning",
  waiting_for_data: "text-warning",
  failed: "text-error",
};

function Row({ label, children, testId, extra }: { label: string; children: ReactNode; testId?: string; extra?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
      <dt>{label}</dt>
      <dd className="font-semibold" data-testid={testId}>
        {children}
      </dd>
      {extra ? <dd className="basis-full">{extra}</dd> : null}
    </div>
  );
}

function Bar({ label, read, total, text }: { label: string; read: number; total: number; text: string }) {
  const pct = total > 0 ? Math.min(100, (read / total) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={read}
      aria-valuetext={text}
      className="h-2 w-full overflow-hidden rounded-full border border-line-strong bg-sunken"
    >
      <div className="h-full bg-primary transition-[width] duration-(--motion-base) ease-standard" style={{ width: `${pct}%` }} />
    </div>
  );
}

const STEP_ICON: Record<StepState, IconName> = {
  done: "status-success",
  current: "state-reading",
  next: "step-next",
  stopped: "status-error",
  noop: "step-next",
};

function StepList({ scan }: { scan: ScanStatusResponse }) {
  const states = stepStates(scan);
  return (
    <ol aria-label={t("scanProgress.steps.label")} className="grid gap-2 md:flex md:flex-wrap md:gap-x-6 lg:grid lg:gap-2">
      {STEPS.map((step, i) => {
        const s = states[step];
        const icon = s === "current" ? STATE_ICON[scan.status === "waiting_for_data" ? "waiting_for_data" : step] : STEP_ICON[s];
        const tone = s === "done" ? "text-success" : s === "stopped" ? "text-error" : s === "current" ? "text-ink" : "text-ink-muted";
        return (
          <li key={step} className="flex items-center gap-2" data-step-state={s}>
            <span className={tone}>
              <Icon name={icon} />
            </span>
            <span className={s === "current" ? "font-semibold" : s === "next" ? "text-ink-muted" : ""}>
              {i + 1}. {t(`scanProgress.steps.${step}`)}
              {s === "noop" ? <span className="text-ink-muted"> ({t("scanProgress.steps.noop")})</span> : <span className="sr-only">, {t(`scanProgress.steps.${s}`)}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function StateLine({ status }: { status: ScanStatusResponse["status"] }) {
  // Paused is not an error: a light warning panel, never the error colour (scan-progress.md).
  const panel = status === "waiting_for_data" ? "rounded-md border border-l-4 border-warning-line bg-warning-bg p-3" : "";
  return (
    <div className={`grid grid-cols-[1.25rem_1fr] gap-x-3 gap-y-1 ${panel}`} data-testid="scan-state">
      <span className={`mt-1 ${STATE_TONE[status] ?? "text-ink"}`}>
        <Icon name={STATE_ICON[status]} />
      </span>
      <p className="font-semibold">{t(`scanState.${status}.label`)}</p>
      <p className={`col-start-2 ${panel ? "text-ink" : "text-ink-muted"}`}>{t(`scanState.${status}.sentence`)}</p>
    </div>
  );
}

export interface PanelStatus {
  /** "Updated 2 s ago" / hidden / offline / unreachable / waiting line, already worded. */
  line: string;
  lineTestId: string;
}

const PRICED_WORDS: Record<Exclude<PricedCounter["kind"], "value" | "soFar">, string> = {
  notStarted: "scanProgress.counter.pricedNotStarted",
  pending: "scanProgress.counter.pricedPending",
  none: "scanProgress.counter.pricedNone",
};

/** The value of the "Token movements priced" row: "{priced} of {total}" with the real total, else its words. */
function pricedValue(c: PricedCounter): string {
  if (c.kind === "value") return t("scanProgress.counter.pricedValue", { priced: c.priced, total: c.total });
  if (c.kind === "soFar") return t("scanProgress.counter.pricedSoFar", { priced: c.priced });
  return t(PRICED_WORDS[c.kind]);
}

export function ProgressPanel({ scan, status }: { scan: ScanStatusResponse; status: PanelStatus }) {
  const tx = txCounter(scan);
  const priced = pricedCounter(scan);
  // The live region follows the current counter: transactions while reading, token movements while pricing.
  const announce = [
    t(`scanState.${scan.status}.label`),
    tx.kind === "value" ? t("scanProgress.counter.transactionsPercent", { percent: quarterPercent(tx.read, tx.total) }) : "",
    priced.kind === "value" && priced.bar ? t("scanProgress.counter.pricedPercent", { percent: quarterPercent(priced.priced, priced.total) }) : "",
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <div className="grid gap-4">
      {/* A failed scan's state is the alert banner above (ScanFailed); it isn't repeated here. */}
      {scan.status === "failed" ? null : <StateLine status={scan.status} />}
      <p className="sr-only" aria-live="polite" data-testid="scan-live">
        {announce}
      </p>
      {tx.kind !== "hidden" ? (
        <dl className="grid gap-3">
          <Row
            label={t("scanProgress.counter.transactions")}
            testId="tx-counter"
            extra={
              tx.kind === "value" ? (
                <Bar label={t("scanProgress.counter.transactions")} read={tx.read} total={tx.total} text={t("scanProgress.counter.transactionsValue", { read: tx.read, total: tx.total })} />
              ) : undefined
            }
          >
            {tx.kind === "counting" ? (
              t("scanProgress.counter.counting")
            ) : tx.kind === "final" ? (
              <span className="inline-flex items-center gap-1">
                <span className="text-success">
                  <Icon name="status-success" />
                </span>
                {formatCount(tx.read)}
              </span>
            ) : (
              t("scanProgress.counter.transactionsValue", { read: tx.read, total: tx.total })
            )}
          </Row>
          <Row
            label={t("scanProgress.counter.priced")}
            testId="priced-counter"
            extra={
              priced.kind === "value" && priced.bar ? (
                <Bar label={t("scanProgress.counter.priced")} read={priced.priced} total={priced.total} text={pricedValue(priced)} />
              ) : undefined
            }
          >
            {pricedValue(priced)}
          </Row>
        </dl>
      ) : null}
      <p className="text-sm text-ink-muted" data-testid={status.lineTestId}>
        {status.line}
      </p>
      <StepList scan={scan} />
    </div>
  );
}

/** The panel before the first response: labels present, values "Loading…" (no grey bars without words). */
export function ProgressPanelLoading() {
  const loading = t("scanProgress.loading");
  return (
    <div className="grid gap-4" aria-busy="true" data-testid="scan-loading">
      <p className="font-semibold">{loading}</p>
      <dl className="grid gap-3">
        <Row label={t("scanProgress.counter.transactions")}>{loading}</Row>
        <Row label={t("scanProgress.counter.priced")}>{loading}</Row>
      </dl>
    </div>
  );
}
