"use client";
// CurrencySwitch (fix-list.md; the searchable picker of M3-06) and FxLabel (README §9). The picker is a WAI-ARIA
// editable combobox with list autocomplete: type a code or name, Arrow keys move, Enter picks, Escape closes. It lists
// only the M2-03 currencies (src/app/lib/currency-options.ts). The choice is in the URL as `?fiat=` and in local
// storage (use-url-state.ts); switching re-reads the values of the same scan, it never starts a new one. "FX: hourly,
// CoinGecko" shows whenever values were converted from USD, and opens its explanation in place.
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { currencyOptions, filterCurrencies, type CurrencyOption } from "@/app/lib/currency-options";
import { t } from "@/app/lib/messages";
import type { Fiat } from "@/core/pricing/currencies";
import { DEFAULT_LOCALE } from "@/i18n/config";

interface Props {
  fiat: Fiat;
  onChange: (fiat: Fiat) => void;
  /** Values for a new currency are on their way: "Updating values to {fiat}…". */
  updating: boolean;
  /** Rates for this currency are still being loaded in the background. */
  ratesLoading: boolean;
}

export function FxLabel({ fiat }: { fiat: Fiat }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (fiat === "usd") return null;
  return (
    <span className="inline-grid gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="inline-flex min-h-target items-center self-start text-sm text-link underline underline-offset-2 md:min-h-target-dense"
        data-testid="fx-label"
      >
        {t("fx.label")}
      </button>
      <span id={id} hidden={!open} className="max-w-measure text-sm text-ink-muted">
        {t("fx.explain")}
      </span>
    </span>
  );
}

const optionLabel = (o: CurrencyOption) => t("fixList.currency.option", { code: o.code.toUpperCase(), name: o.name });

/** Open/closed, the typed query and the active option of the combobox. `query === null` means closed. */
function useCurrencyCombobox(fiat: Fiat, onPick: (fiat: Fiat) => void) {
  const options = useMemo(() => currencyOptions(DEFAULT_LOCALE), []);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const shown = query === null ? [] : filterCurrencies(options, query);
  const openAt = (q: string) => {
    setQuery(q);
    setActive(q ? 0 : Math.max(0, options.findIndex((o) => o.code === fiat)));
  };
  const pick = (code: Fiat) => {
    setQuery(null);
    if (code !== fiat) onPick(code);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const move = (to: number) => (e.preventDefault(), setActive(Math.max(0, Math.min(shown.length - 1, to))));
    if (e.key === "ArrowDown") return query === null ? (e.preventDefault(), openAt("")) : move(active + 1);
    if (e.key === "ArrowUp") return query === null ? undefined : move(active - 1);
    if (e.key === "Home" && query !== null && shown.length > 0) return move(0);
    if (e.key === "End" && query !== null && shown.length > 0) return move(shown.length - 1);
    if (e.key === "Enter" && query !== null) return e.preventDefault(), shown[active] ? pick(shown[active].code) : undefined;
    if (e.key === "Escape" && query !== null) return e.preventDefault(), setQuery(null);
  };
  const current = options.find((o) => o.code === fiat) ?? options[0]!;
  return { query, shown, active, setActive, openAt, close: () => setQuery(null), pick, onKeyDown, current };
}

export function CurrencySwitch({ fiat, onChange, updating, ratesLoading }: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const input = useRef<HTMLInputElement>(null);
  const c = useCurrencyCombobox(fiat, onChange);
  const open = c.query !== null;
  const activeId = open && c.shown[c.active] ? `${id}-${c.shown[c.active]!.code}` : undefined;
  const status = updating || ratesLoading ? t("fixList.loading.currency", { fiat: fiat.toUpperCase() }) : "";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {t("fixList.currency.label")}
      </label>
      <div className="relative">
        <input
          ref={input}
          id={id}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          value={open ? c.query! : optionLabel(c.current)}
          placeholder={t("fixList.currency.search")}
          onClick={() => (open ? undefined : c.openAt(""))}
          // Typing into the closed box starts a fresh search, not "INR · Indian Rupeeg".
          onChange={(e) => c.openAt(open ? e.target.value : e.target.value.replace(optionLabel(c.current), ""))}
          onFocus={(e) => e.target.select()}
          onKeyDown={c.onKeyDown}
          onBlur={c.close}
          className="min-h-target w-64 max-w-full rounded-sm border border-line-strong bg-surface px-3 text-ink md:min-h-target-dense"
          data-testid="currency-picker"
          data-fiat={fiat}
        />
        <CurrencyList id={id} listId={listId} open={open} query={c.query ?? ""} shown={c.shown} active={c.active} fiat={fiat} onHover={c.setActive} onPick={c.pick} />
      </div>
      <span role="status" aria-live="polite" className="text-sm text-ink-muted" data-testid="currency-status">
        {open ? t("fixList.currency.count", { count: c.shown.length }) : status}
      </span>
      <FxLabel fiat={fiat} />
    </div>
  );
}

interface ListProps {
  id: string;
  listId: string;
  open: boolean;
  query: string;
  shown: CurrencyOption[];
  active: number;
  fiat: Fiat;
  onHover: (i: number) => void;
  onPick: (fiat: Fiat) => void;
}

function CurrencyList({ id, listId, open, query, shown, active, fiat, onHover, onPick }: ListProps) {
  return (
    <div hidden={!open} className="absolute inset-x-0 top-full z-20 mt-1 rounded-sm border border-line-strong bg-surface shadow-2">
      <ul id={listId} role="listbox" aria-label={t("fixList.currency.list")} className="max-h-72 overflow-y-auto py-1">
        {shown.map((o, i) => (
          <li
            key={o.code}
            id={`${id}-${o.code}`}
            role="option"
            aria-selected={o.code === fiat}
            // Keep focus in the input: a mouse press would blur it (and close the list) before the click lands.
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => onHover(i)}
            onClick={() => onPick(o.code)}
            ref={(el) => {
              if (i === active && el) el.scrollIntoView({ block: "nearest" });
            }}
            className={`flex min-h-target cursor-pointer items-center gap-3 px-3 md:min-h-target-dense ${i === active ? "bg-sunken outline-2 -outline-offset-2 outline-focus" : ""}`}
            data-testid={`currency-option-${o.code}`}
          >
            <span className="w-10 font-semibold">{o.code.toUpperCase()}</span>
            <span className="min-w-0 truncate text-ink-muted">{o.name}</span>
            {o.code === fiat ? <span aria-hidden="true" className="ml-auto pr-1">✓</span> : null}
          </li>
        ))}
      </ul>
      {open && shown.length === 0 ? <p className="px-3 py-2 text-sm text-ink-muted">{t("fixList.currency.noMatch", { query })}</p> : null}
    </div>
  );
}
