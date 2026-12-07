// The export formats served by GET /api/scans/:id/exports/:format (M3-04). Each names the fiat its values are in
// and its pure formatter. Koinly Custom Prices (M3-03) has its own route. Pure (ADR 0001).
import { z } from "zod";
import type { Fiat } from "../pricing/currencies";
import { awakenCsv } from "./awaken";
import { checklistCsv } from "./cointracker-checklist";
import { genericCsv, genericJson } from "./generic";
import { koinxCsv, koinxFiat } from "./koinx";
import type { ExportFile, ExportScan } from "./types";

export const EXPORT_FORMATS = ["awaken", "koinx", "cointracker-checklist", "generic-csv", "json"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const exportFormatSchema = z.enum(EXPORT_FORMATS);

interface FormatSpec {
  /** The fiat the file's values are written in, given the one asked for. */
  fiat: (requested: Fiat) => Fiat;
  render: (scan: ExportScan) => ExportFile;
}

const usdOnly = (): Fiat => "usd";
const asked = (requested: Fiat): Fiat => requested;

export const FORMAT_SPECS: Readonly<Record<ExportFormat, FormatSpec>> = {
  // Awaken and the checklist are USD (tax-formats note §5: "Values are in USD; your tool converts").
  awaken: { fiat: usdOnly, render: awakenCsv },
  koinx: { fiat: koinxFiat, render: koinxCsv },
  "cointracker-checklist": { fiat: usdOnly, render: checklistCsv },
  "generic-csv": { fiat: asked, render: genericCsv },
  json: { fiat: asked, render: genericJson },
};

export function renderExport(format: ExportFormat, scan: ExportScan): ExportFile {
  return FORMAT_SPECS[format].render(scan);
}
