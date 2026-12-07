"use client";
// ChecklistTable (export.md, CoinTracker panel): one row per edit, with a "Done" tick kept in local storage only.
// A needs-review row shows its reason and no price: nothing is invented.
import { useMemo, useSyncExternalStore } from "react";
import { shortenMiddle } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { ChecklistRow } from "@/core/exports/cointracker-checklist";

const CHANGED = "unpriced:cointracker-done";

function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "[]";
  } catch {
    return "[]"; // Storage blocked: nothing ticked.
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** Ticked leg ids, kept in local storage only (server render: none ticked). */
function useDone(scanId: string): [ReadonlySet<number>, (legId: number, done: boolean) => void] {
  const key = `unpriced:cointracker-done:${scanId}`;
  const stored = useSyncExternalStore(subscribe, () => readStored(key), () => "[]");
  const done = useMemo(() => {
    try {
      const ids = JSON.parse(stored) as unknown;
      return new Set(Array.isArray(ids) ? ids.filter((x): x is number => typeof x === "number") : []);
    } catch {
      return new Set<number>();
    }
  }, [stored]);
  const toggle = (legId: number, on: boolean) => {
    const next = new Set(done);
    if (on) next.add(legId);
    else next.delete(legId);
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
      window.dispatchEvent(new Event(CHANGED));
    } catch {
      // Storage blocked: the tick can't be kept.
    }
  };
  return [done, toggle];
}

export function ChecklistTable({ scanId, rows }: { scanId: string; rows: ChecklistRow[] }) {
  const [done, toggle] = useDone(scanId);
  if (rows.length === 0) return <p className="text-ink-muted">{t("export.cointracker.empty")}</p>;
  const col = (k: string) => t(`export.cointracker.col.${k}`);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" data-testid="checklist-table">
        <caption className="pb-2 text-left font-semibold">{t("export.cointracker.caption")}</caption>
        <thead>
          <tr className="border-b border-line">
            {["done", "time", "tx", "token", "quantity", "unitPrice", "total", "action"].map((k) => (
              <th key={k} scope="col" className="px-2 py-1 whitespace-nowrap">{col(k)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.legId} className="border-b border-line align-top" data-testid="checklist-row">
              <td className="px-2 py-1">
                <input
                  type="checkbox"
                  className="min-h-6 min-w-6"
                  checked={done.has(r.legId)}
                  onChange={(e) => toggle(r.legId, e.target.checked)}
                  aria-label={t("export.cointracker.doneLabel", { token: r.symbol ?? shortenMiddle(r.mint) })}
                />
              </td>
              <td className="px-2 py-1 whitespace-nowrap">{r.time}</td>
              <td className="px-2 py-1 font-mono whitespace-nowrap" title={r.signature}>{shortenMiddle(r.signature)}</td>
              <td className="px-2 py-1 font-mono whitespace-nowrap" title={r.mint}>{r.symbol ?? shortenMiddle(r.mint)}</td>
              <td className="px-2 py-1 font-mono">{r.quantity}</td>
              <td className="px-2 py-1 font-mono">{r.unitPrice ?? "—"}</td>
              <td className="px-2 py-1 font-mono">{r.total ?? "—"}</td>
              <td className="px-2 py-1">
                {r.unitPrice === null ? (
                  <span>
                    {t("export.cointracker.needsReview")}: <span className="text-ink-muted">{r.note.replace(/^Needs review: /, "")}</span>
                  </span>
                ) : (
                  r.action
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
