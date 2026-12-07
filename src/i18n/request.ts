// next-intl request config (wired by createNextIntlPlugin in next.config.ts). No locale routing: one locale, read
// from config, so pages stay static (nothing here reads headers or cookies).
import { getRequestConfig } from "next-intl/server";
import { DEFAULT_LOCALE, MESSAGES } from "./config";

export default getRequestConfig(async () => ({
  locale: DEFAULT_LOCALE,
  messages: MESSAGES[DEFAULT_LOCALE],
}));
