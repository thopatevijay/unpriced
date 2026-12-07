"use client";
// `Address` (docs/design/README.md §9): middle-truncated monospace value with a copy button whose
// accessible name says what it copies. The full value is in `title` and is what gets copied.
import { useState } from "react";
import { shortenMiddle } from "../lib/format";
import { t } from "../lib/messages";
import { Icon } from "./Icon";

export function Address({ value, copyLabel, display }: { value: string; copyLabel: string; display?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <span className="inline-flex max-w-full items-center gap-1 align-middle">
      <span className="font-mono text-sm break-all" title={value}>
        {display ?? shortenMiddle(value)}
      </span>
      <button
        type="button"
        onClick={copy}
        className="inline-flex min-h-target min-w-target items-center justify-center rounded-sm text-ink-muted hover:text-ink md:min-h-target-dense md:min-w-8"
      >
        <Icon name="copy" />
        <span className="sr-only">{copyLabel}</span>
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? t("common.copied") : ""}
      </span>
    </span>
  );
}
