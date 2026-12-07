"use client";
// ToolChooser (export.md): a <fieldset> of radio cards, Koinly first; the chosen tool's panel opens below (beside
// it from lg). Downloads are <a download> links to the export API, so they work without JavaScript.
import Link from "next/link";
import { useState } from "react";
import { Banner } from "@/app/_components/Banner";
import { t } from "@/app/lib/messages";
import { ATTRIBUTION } from "@/core/exports/csv";
import type { ChecklistRow } from "@/core/exports/cointracker-checklist";
import { koinxFiat } from "@/core/exports/koinx";
import type { Fiat } from "@/core/pricing/currencies";
import { ChecklistTable } from "./ChecklistTable";

const TOOLS = ["koinly", "awaken", "koinx", "cointracker", "other"] as const;
type Tool = (typeof TOOLS)[number];

const BUTTON = "inline-flex min-h-target items-center justify-center justify-self-start rounded-sm bg-primary px-4 font-semibold text-on-primary";

function Download({ href, label, testId }: { href: string; label: string; testId: string }) {
  return (
    <a href={href} download className={BUTTON} data-testid={testId}>
      {label}
    </a>
  );
}

function Attribution() {
  return <p className="text-sm text-ink-muted">{ATTRIBUTION}</p>;
}

function ReplaceWarning() {
  return (
    <Banner tone="warning" title={t("export.replace.title")} headingLevel={3} testId="export-replace-warning">
      <p>{t("export.replace.warning")}</p>
    </Banner>
  );
}

function Panel({ tool, scanId, fiat, checklist }: { tool: Tool; scanId: string; fiat: Fiat; checklist: ChecklistRow[] }) {
  const api = (format: string, f?: Fiat) => `/api/scans/${encodeURIComponent(scanId)}/exports/${format}${f && f !== "usd" ? `?fiat=${f}` : ""}`;
  if (tool === "koinly") {
    return (
      <Link href={`/scan/${encodeURIComponent(scanId)}/export/koinly`} className={BUTTON} data-testid="export-koinly-link">
        {t("export.koinlyOpen")}
      </Link>
    );
  }
  if (tool === "awaken") {
    return (
      <>
        <ReplaceWarning />
        <p className="text-sm text-ink-muted">{t("export.awaken.values")}</p>
        <Download href={api("awaken")} label={t("export.awaken.download")} testId="export-download-awaken" />
        <Attribution />
      </>
    );
  }
  if (tool === "koinx") {
    const kf = koinxFiat(fiat);
    return (
      <>
        <ReplaceWarning />
        <p className="text-sm text-ink-muted">
          {t("export.koinx.fiat", { fiat: kf.toUpperCase() })} {kf !== fiat ? t("export.koinx.fiatFallback") : null} {t("export.koinx.noValue")}
        </p>
        <Download href={api("koinx", kf)} label={t("export.koinx.download")} testId="export-download-koinx" />
        <Attribution />
      </>
    );
  }
  if (tool === "cointracker") {
    return (
      <>
        <p className="max-w-measure">{t("export.cointracker.note")}</p>
        <Download href={api("cointracker-checklist")} label={t("export.cointracker.download")} testId="export-download-cointracker" />
        <ChecklistTable scanId={scanId} rows={checklist} />
        <Attribution />
      </>
    );
  }
  return (
    <>
      <p className="text-sm text-ink-muted">{t("export.other.csvDesc")}</p>
      <Download href={api("generic-csv", fiat)} label={t("export.other.csv")} testId="export-download-generic-csv" />
      <p className="text-sm text-ink-muted">{t("export.other.jsonDesc")}</p>
      <Download href={api("json", fiat)} label={t("export.other.json")} testId="export-download-json" />
      <Attribution />
    </>
  );
}

export function ToolChooser({ scanId, fiat, checklist }: { scanId: string; fiat: Fiat; checklist: ChecklistRow[] }) {
  const [tool, setTool] = useState<Tool | null>(null);
  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <fieldset className="grid content-start gap-2 md:grid-cols-2 lg:col-span-5 lg:grid-cols-1">
        <legend className="mb-2 text-base font-semibold">{t("export.chooser.legend")}</legend>
        {TOOLS.map((id) => (
          <label
            key={id}
            className={`flex min-h-target cursor-pointer items-start gap-3 rounded-md border p-3 ${tool === id ? "border-line-strong bg-surface" : "border-line"}`}
          >
            <input type="radio" name="export-tool" value={id} checked={tool === id} onChange={() => setTool(id)} className="mt-1" data-testid={`export-tool-${id}`} />
            <span className="grid">
              <span className="font-semibold">{t(`export.tool.${id}`)}</span>
              <span className="text-sm text-ink-muted">{t(`export.tool.${id}Desc`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {tool ? (
        <section aria-label={t(`export.tool.${tool}`)} className="grid content-start gap-4 lg:sticky lg:top-4 lg:col-span-7" data-testid={`export-panel-${tool}`}>
          <h2 className="text-lg font-semibold">{t(`export.tool.${tool}`)}</h2>
          <Panel tool={tool} scanId={scanId} fiat={fiat} checklist={checklist} />
        </section>
      ) : null}
    </div>
  );
}
