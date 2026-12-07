"use client";
// KoinlyDropZone (start.md, fix-list.md; M3-05): an optional disclosure with a file input and a drop target for
// Koinly's Missing prices export. The file is parsed in a Web Worker on this device and never uploaded; the
// status line says so. The file input is the keyboard path; dropping a file onto the zone does the same.
import { useId, useState, type DragEvent } from "react";
import { Icon } from "@/app/_components/Icon";
import { t } from "@/app/lib/messages";
import type { SkipReason } from "@/core/exports/koinly-missing-rates";
import { addKoinlyFile, removeKoinlyFile, useKoinlyFile, type KoinlyError, type KoinlyFileState } from "./koinly-store";

const ERROR_KEY: Record<KoinlyError, string> = {
  not_koinly: "koinlyFile.error.notKoinly",
  too_large: "koinlyFile.error.tooLarge",
  empty: "koinlyFile.error.empty",
  read: "koinlyFile.error.read",
};

/** The accepted / partial line for a parsed file. */
export function acceptedLine(s: Extract<KoinlyFileState, { status: "ready" }>): string {
  const entries = Object.entries(s.skipped) as Array<[SkipReason, number]>;
  const skipped = entries.reduce((a, [, n]) => a + n, 0);
  if (skipped === 0) return t("koinlyFile.accepted", { rows: s.read });
  const reason = entries.map(([r, n]) => `${t(`koinlyFile.skip.${r}`)} (${n})`).join("; ");
  return t("koinlyFile.partial", { rows: s.read, skipped, reason });
}

function Status({ state }: { state: KoinlyFileState }) {
  if (state.status === "reading") return <span className="text-ink-muted">{t("koinlyFile.reading")}</span>;
  if (state.status === "error") {
    return (
      <span className="flex gap-2 text-error" data-testid="koinly-error">
        <Icon name="status-error" />
        <span className="text-ink">{t(ERROR_KEY[state.error])}</span>
      </span>
    );
  }
  if (state.status !== "ready") return null;
  const partial = Object.keys(state.skipped).length > 0;
  return (
    <span className={`flex gap-2 ${partial ? "text-warning" : "text-success"}`} data-testid="koinly-accepted">
      <Icon name={partial ? "status-warning" : "status-success"} />
      <span className="text-ink">{acceptedLine(state)}</span>
    </span>
  );
}

export function KoinlyDropZone({ open: initiallyOpen = false }: { open?: boolean }) {
  const state = useKoinlyFile();
  const ids = { help: useId(), status: useId() };
  const [over, setOver] = useState(false);
  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void addKoinlyFile(file);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    take(e.dataTransfer.files);
  };
  const open = initiallyOpen || state.status !== "idle";
  return (
    <details open={open || undefined} className="group grid gap-3 text-sm" data-testid="koinly-drop">
      <summary className="inline-flex min-h-target cursor-pointer list-none items-center font-semibold text-link underline underline-offset-2 md:min-h-target-dense [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="mr-1.5 inline-block no-underline transition-transform group-open:rotate-90">
          ▸
        </span>
        {state.status === "ready" ? t("koinlyFile.replace") : t("koinlyFile.toggle")}
      </summary>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        data-testid="koinly-zone"
        className={`mt-2 grid gap-3 rounded-md border-2 border-dashed p-4 ${over ? "border-ink bg-sunken" : "border-line-strong bg-surface"}`}
      >
        <p id={ids.help} className="max-w-measure text-ink-muted">
          {t("koinlyFile.help")} {t("koinlyFile.how")}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label className="inline-flex min-h-target cursor-pointer items-center rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus">
            {t("koinlyFile.choose")}
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              aria-describedby={`${ids.help} ${ids.status}`}
              data-testid="koinly-input"
              onChange={(e) => {
                take(e.currentTarget.files);
                e.currentTarget.value = "";
              }}
            />
          </label>
          <span className="text-ink-muted">{t("koinlyFile.drop")}</span>
        </div>
        <p id={ids.status} role="status" aria-live="polite" aria-busy={state.status === "reading"}>
          <Status state={state} />
        </p>
        {state.status === "ready" || state.status === "error" ? (
          <button type="button" onClick={removeKoinlyFile} className="inline-flex min-h-target items-center justify-self-start text-link underline underline-offset-2 md:min-h-target-dense">
            {t("koinlyFile.remove")}
          </button>
        ) : null}
      </div>
    </details>
  );
}
