"use client";
// Scan `failed` (scan-progress.md, error): an alert banner once, with "Scan again" starting a new scan of the
// same wallet (a failed scan releases its dedupe key, so the POST creates a new one).
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Banner } from "@/app/_components/Banner";
import { t } from "@/app/lib/messages";
import { rescan } from "./api";

/** States the gap's size from the counters; the API has no list of unread ranges. */
function failedBody(read: number, total: number): string {
  if (total === 0) return t("scanProgress.error.failed.bodyNoCount");
  if (read >= total) return t("scanProgress.error.failed.bodyAllRead", { total });
  return t("scanProgress.error.failed.body", { unread: total - read, total, read });
}

export function ScanFailed({ wallet, read, total }: { wallet: string; read: number; total: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function again() {
    setBusy(true);
    setFailed(false);
    const id = await rescan(wallet);
    if (id) router.push(`/scan/${id}`);
    else {
      setFailed(true);
      setBusy(false);
    }
  }
  return (
    <Banner tone="error" role="alert" title={t("scanState.failed.label")} testId="scan-failed">
      <p>{failedBody(read, total)}</p>
      <button
        type="button"
        onClick={again}
        disabled={busy}
        aria-busy={busy}
        className="mt-3 inline-flex min-h-target items-center justify-center rounded-sm bg-primary px-4 font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-60"
      >
        {t("scanProgress.error.failed.action")}
      </button>
      {failed ? <p className="mt-2 text-sm">{t("scanProgress.error.failed.actionFailed")}</p> : null}
    </Banner>
  );
}
