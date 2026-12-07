"use client";
// The start form (docs/design/screens/start.md): paste a wallet, check it on blur and submit, POST
// /api/scans and open /scan/{id}. The server stays authoritative; its errors render as designed banners.
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { timeAgo } from "../lib/format";
import { t } from "../lib/messages";
import { offlineError, startErrorFor, type StartBanner } from "../lib/start-errors";
import { useOnline } from "../lib/use-browser";
import { checkWallet, normaliseWalletInput } from "../lib/wallet-input";
import { Banner } from "./Banner";

/** A real public wallet from the M0-03 recorded set (pump.fun trader). M2-08 picks the ground-truth one. */
export const PUBLIC_EXAMPLE_WALLET = "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj";

const CACHED_REDIRECT_MS = 1500;

function fieldError(value: string): string | null {
  const check = checkWallet(value);
  if (check.ok) return null;
  return check.reason === "invalidCharacter" ? t("start.error.invalidCharacter", { char: check.char }) : t("start.error.invalidAddress");
}

async function cachedLine(id: string): Promise<string> {
  try {
    const res = await fetch(`/api/scans/${id}`, { cache: "no-store" });
    const body = (await res.json()) as { createdAt?: string };
    if (res.ok && body.createdAt) return t("start.form.cached", { ago: timeAgo(new Date(body.createdAt)) });
  } catch {
    // The line is a courtesy; the redirect still happens.
  }
  return t("start.form.cached", { ago: t("start.form.cachedToday") });
}

export function WalletForm() {
  const router = useRouter();
  const online = useOnline();
  const ids = { field: useId(), help: useId(), error: useId(), offline: useId() };
  const fieldRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<StartBanner | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (apiError) bannerRef.current?.focus();
  }, [apiError]);

  function validate(raw: string): string | null {
    const trimmed = normaliseWalletInput(raw);
    if (trimmed !== raw) setValue(trimmed);
    const problem = fieldError(trimmed);
    setError(problem);
    return problem ? null : trimmed;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setApiError(null);
    const wallet = validate(value);
    if (!wallet) {
      fieldRef.current?.focus();
      return;
    }
    if (!navigator.onLine) return setApiError(offlineError());
    setBusy(true);
    setStatus(t("start.form.submitting"));
    try {
      const res = await fetch("/api/scans", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; code?: string };
      if (res.ok && body.id) {
        if (res.status === 200) {
          setStatus(await cachedLine(body.id));
          await new Promise((r) => setTimeout(r, CACHED_REDIRECT_MS));
        }
        router.push(`/scan/${body.id}`);
        return;
      }
      const mapped = startErrorFor(res.status, body.code, res.headers.get("retry-after"));
      if (mapped.kind === "inline") {
        setError(t("start.error.invalidAddress"));
        fieldRef.current?.focus();
      } else setApiError(mapped);
    } catch {
      // fetch rejects only when the network didn't carry the request: the designed "offline" state.
      setApiError(offlineError());
    }
    setBusy(false);
    setStatus("");
  }

  const describedBy = [ids.help, error ? ids.error : null].filter(Boolean).join(" ");

  return (
    <div className="grid gap-4">
      {apiError ? (
        <Banner tone="error" role="alert" title={apiError.title} headingRef={bannerRef} testId={`start-error-${apiError.code}`}>
          <p>{apiError.body}</p>
        </Banner>
      ) : null}
      <form onSubmit={submit} noValidate className="grid gap-3" aria-busy={busy}>
        <div className="grid gap-1">
          <label htmlFor={ids.field} className="font-semibold">
            {t("start.form.wallet.label")}
          </label>
          <input
            ref={fieldRef}
            id={ids.field}
            name="wallet"
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={value}
            readOnly={busy}
            onChange={(e) => setValue(e.target.value)}
            onBlur={(e) => {
              // Moving to Scan wallet submits, which validates; checking here too would insert the error
              // line between mousedown and mouseup, shift the button and swallow the click.
              const toSubmit = e.relatedTarget instanceof HTMLButtonElement && e.relatedTarget.type === "submit";
              if (value && !toSubmit) validate(value);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={`min-h-target w-full rounded-sm border bg-surface px-3 font-mono text-sm text-ink ${error ? "border-error-line border-2" : "border-line-strong"}`}
          />
          <p id={ids.help} className="text-sm text-ink-muted">
            {t("start.form.wallet.help")}
          </p>
          {error ? (
            <p id={ids.error} className="text-sm font-semibold text-error" data-testid="wallet-error">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
          <button
            type="submit"
            disabled={!online}
            aria-describedby={!online ? ids.offline : undefined}
            className="inline-flex min-h-target w-full items-center justify-center gap-2 rounded-sm bg-primary px-5 font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60 md:w-auto"
          >
            {busy ? <span aria-hidden className="size-3 animate-pulse rounded-full bg-on-primary motion-reduce:animate-none" /> : null}
            <span>{busy ? t("start.form.submitting") : t("start.form.submit")}</span>
          </button>
          {!online ? (
            <p id={ids.offline} className="text-sm text-ink-muted">
              {t("start.form.offline")}
            </p>
          ) : (
            <button
              type="button"
              onClick={() => {
                setValue(PUBLIC_EXAMPLE_WALLET);
                setError(null);
                fieldRef.current?.focus();
              }}
              className="inline-flex min-h-target items-center self-start text-link underline underline-offset-2 md:self-auto"
            >
              {t("start.form.tryPublic")}
            </button>
          )}
        </div>
        <p aria-live="polite" className="text-sm text-ink-muted" data-testid="start-status">
          {status && status !== t("start.form.submitting") ? status : <span className="sr-only">{status}</span>}
        </p>
      </form>
    </div>
  );
}
