// SourcesList (dead-tokens.md): each CoinGecko request behind the record once, numbered, with the facts it backs, a
// link to the reference page of its endpoint and the public GeckoTerminal / CoinGecko page anyone can open to check
// it. Facts cite these numbers (SourceRefs); a fact CoinGecko gave nothing for is listed as a gap. Requests are shown
// as sent (path and params; never a key).
import { t } from "@/app/lib/messages";
import type { RecordFact } from "@/core/records/types";
import { LocalTime } from "./LocalTime";
import { CoverageGap } from "./parts";
import type { SourceView } from "./view-model";

export const sourceAnchor = (n: number) => `dead-src-${n}`;

function Link({ href, children, className = "" }: { href: string; children: string; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-target items-center md:min-h-target-dense ${className}`}>
      {children}
      <span className="sr-only"> {t("common.newTab")}</span>
    </a>
  );
}

/** "Source 1, 3" after a fact: in-page links to the numbered requests below. */
export function SourceRefs({ sources, fact }: { sources: readonly SourceView[]; fact: RecordFact }) {
  const cited = sources.filter((s) => s.facts.includes(fact));
  if (cited.length === 0) return null;
  return (
    <span className="text-sm text-ink-muted" data-testid={`dead-refs-${fact}`}>
      {t("deadTokens.record.source.cite", { count: cited.length })}{" "}
      {cited.map((s, i) => (
        <span key={s.n}>
          {i > 0 ? ", " : null}
          <a href={`#${sourceAnchor(s.n)}`} aria-label={t("deadTokens.record.source.citeLabel", { n: s.n })}>
            {s.n}
          </a>
        </span>
      ))}
    </span>
  );
}

function Source({ s }: { s: SourceView }) {
  return (
    <li id={sourceAnchor(s.n)} className="source grid gap-0.5 border-l-2 border-line pl-3 text-sm" data-testid="dead-source">
      <p className="font-semibold">
        {s.n}. {s.facts.map((f) => t(`deadTokens.factName.${f}`)).join(" · ")}
      </p>
      <code className="font-mono text-xs break-all" title={s.request.full}>
        {s.request.display}
      </code>
      <span className="text-ink-muted">
        {t("deadTokens.record.source.fetched")} <LocalTime iso={s.fetchedAt} />
      </span>
      <span className="text-ink-muted" data-testid="dead-source-hash">
        {t("deadTokens.record.source.hash")} <code className="font-mono text-xs break-all">{s.responseSha256}</code>
      </span>
      <span className="flex flex-wrap gap-x-4">
        {s.docsUrl ? <Link href={s.docsUrl} className="docs-link">{t("deadTokens.record.source.endpointDocs")}</Link> : null}
        {s.pages.map((p) => (
          <Link key={p.url} href={p.url}>
            {p.label}
          </Link>
        ))}
      </span>
    </li>
  );
}

export function SourcesList({ sources, gaps }: { sources: readonly SourceView[]; gaps: readonly RecordFact[] }) {
  return (
    <div className="grid gap-3">
      <ol className="grid gap-3 md:grid-cols-2" data-testid="dead-sources">
        {sources.map((s) => (
          <Source key={s.n} s={s} />
        ))}
      </ol>
      {gaps.map((f) => (
        <CoverageGap key={f} fact={f} />
      ))}
    </div>
  );
}
