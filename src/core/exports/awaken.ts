// Awaken full-wallet CSV (M3-04, ADR 0007). It REPLACES the synced wallet in Awaken; the export screen warns not
// to upload it alongside the sync. Pure (ADR 0001).
//
// Format: https://intercom.help/awakentax/en/articles/10422149-how-to-format-your-csv-for-awaken-tax (read
// 2026-12-07). Header spelling follows Awaken's sample `awaken_multi_asset_template.csv` linked from that article:
//   Date,Received Quantity,Received Currency,Received Fiat Amount,Sent Quantity,Sent Currency,Sent Fiat Amount,
//   Received Quantity 2,Received Currency 2,Sent Quantity 2,Sent Currency 2,Fee Amount,Fee Currency,Notes,Tag
// Slot 1 has no suffix; slot k ≥ 2 is "<column> k". The template shows no fiat column for slot 2; the article
// lists `Received Fiat Amount [number]` as an optional repeatable column, so slot k ≥ 2 carries "Received Fiat
// Amount k" / "Sent Fiat Amount k". The article adds the optional `Transaction Hash` column ("Add a column named
// 'Transaction Hash'"), placed before Notes. Rules from the article: Date `MM/DD/YYYY HH:MM:SS` in UTC; fiat
// amount = total value of the row's quantity; no negative numbers; at most eight decimal places.
//
// One row per wallet event (spam excluded), slots numbered as needed. Values in USD. A leg without a USD price
// gets an empty fiat cell (never an invented value); Notes carries "Data by CoinGecko API · <tier>".
import { roundDecimal } from "../decimal";
import { ATTRIBUTION, fileSafe, num, toCsv, usDateTime, type CsvCell } from "./csv";
import { currencyCode, isWalletRowEvent, legAmount, legUsdValue, primaryLeg, solAmount, splitEvent, tierNote } from "./model";
import type { ExportEvent, ExportFile, ExportLeg, ExportScan } from "./types";

/** Awaken accepts at most eight decimal places. */
export const AWAKEN_PLACES = 8;

const suffix = (k: number) => (k === 1 ? "" : ` ${k}`);

function slotHeader(k: number): string[] {
  const s = suffix(k);
  return [
    `Received Quantity${s}`, `Received Currency${s}`, `Received Fiat Amount${s}`,
    `Sent Quantity${s}`, `Sent Currency${s}`, `Sent Fiat Amount${s}`,
  ];
}

export function awakenHeader(slots: number): string[] {
  const slotCols = Array.from({ length: slots }, (_, i) => slotHeader(i + 1)).flat();
  return ["Date", ...slotCols, "Fee Amount", "Fee Currency", "Transaction Hash", "Notes", "Tag"];
}

const q = (value: string): CsvCell => num(roundDecimal(value, AWAKEN_PLACES));

function legCells(leg: ExportLeg | undefined): CsvCell[] {
  if (!leg) return [null, null, null];
  const usd = legUsdValue(leg);
  return [q(legAmount(leg)), currencyCode(leg.mint), usd === null ? null : q(usd)];
}

function awakenRow(event: ExportEvent, slots: number): CsvCell[] {
  const { received, sent, feeLamports } = splitEvent(event);
  const slotCells = Array.from({ length: slots }, (_, i) => [...legCells(received[i]), ...legCells(sent[i])]).flat();
  const fee: CsvCell[] = feeLamports === null ? [null, null] : [q(solAmount(feeLamports)), "SOL"];
  return [usDateTime(event.blockTime), ...slotCells, ...fee, event.signature, tierNote(ATTRIBUTION, primaryLeg(event)), null];
}

/** The rows' events: the wallet's own events with a token movement, spam excluded. */
export const awakenEvents = (scan: ExportScan): ExportEvent[] => scan.events.filter(isWalletRowEvent);

export function awakenCsv(scan: ExportScan): ExportFile {
  const events = awakenEvents(scan);
  const slots = Math.max(1, ...events.map((e) => {
    const s = splitEvent(e);
    return Math.max(s.received.length, s.sent.length);
  }));
  return {
    filename: `unpriced-awaken-${fileSafe(scan.id.slice(0, 8))}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: toCsv(awakenHeader(slots), events.map((e) => awakenRow(e, slots))),
  };
}
