// Locale config (next-intl, M3-06). English only at launch; the keys are ready for more languages (roadmap).
// Messages live in src/app/messages/<locale>.json, keyed per docs/design/README.md §9.
import en from "../app/messages/en.json";

export const LOCALES = ["en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

export const MESSAGES: Record<Locale, typeof en> = { en };
