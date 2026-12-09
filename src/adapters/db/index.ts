// Repository module (M1-01): typed insert/upsert helpers keyed on natural keys, over any Drizzle
// Postgres client. Idempotent workflow steps rely on these upserts.
export type { AnyDb } from "./types";
export {
  advanceScan,
  failScan,
  findLiveScanByDedupeKey,
  findCachedScan,
  getScan,
  insertScan,
  releaseExpiredDedupeKey,
  spendCgCall,
  addCgCacheHits,
  endWaitingSpell,
  toScan,
  type AdvanceScan,
} from "./scans";
export { loadSloScans } from "./slo";
export { incrementCapped, takeTokens, takeWindow, windowBucket, type BucketConfig, type TakeResult, type WindowLimit } from "./rate-bucket";
export { countScanLegs, countTransactionsBeforeSlot, listEventsPage, upsertEvents, upsertLegs, type EventKey, type EventPageCursor } from "./ledger";
export { insertPriceAssignments, upsertPriceAssignments, type LegPriceAssignment } from "./pricing";
export { upsertCandles, upsertFxHourly, upsertReceipt, upsertTradePrices } from "./market";
export { listDeadRecords, listRecordMints, upsertDeadRecords } from "./records";
export { deadRecordValues, heldAtLastTrade, loadDeadRecord, loadDeadTokens, type DeadTokenList, type DeadTokenRecord, type HeldAmount } from "./dead-tokens";
export { fxGapRange, getFiatValues, listFxRates, type FiatValueQuery, type FxGapRange, type LegFiatValue } from "./fx";
export {
  commitReadPage,
  finishRead,
  getReadState,
  minEventSlot,
  savePreflight,
  type PreflightResult,
  type ReadPageCommit,
  type ReadPageResult,
  type ReadState,
} from "./read";
export {
  commitPriceChunk,
  finishPriceFetch,
  finishPricing,
  getPriceState,
  listScanEvents,
  loadMarketResults,
  saveMarketResult,
  scanAssignmentSummary,
  unassignedLegIds,
  type AssignedLeg,
  type PriceChunkCommit,
  type PriceState,
  type StoredEvent,
  type StoredLeg,
} from "./price";
export { fixSummary, getReceipts, listFixPage, type FixEvent, type FixLeg, type FixPageQuery, type FixSummaryCounts, type StoredReceipt } from "./fix-list";
export { listKoinlyExportLegs, type KoinlyExportLeg } from "./exports";
