import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { THEME_SCRIPT } from "@/core/security/inline-scripts";
import { DEFAULT_LOCALE } from "@/i18n/config";
import { SkipLink } from "./_components/SkipLink";
import { t } from "./lib/messages";
import "./styles/globals.css";

export const metadata: Metadata = {
  title: t("common.wordmark"),
  description: t("common.metaDescription"),
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f1f4f2" },
    { media: "(prefers-color-scheme: dark)", color: "#141b19" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang={DEFAULT_LOCALE} data-theme="light" suppressHydrationWarning>
      <head>
        {/* Theme before first paint; allowed by hash under the nonce CSP (src/core/security/inline-scripts.ts). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-dvh flex-col bg-page font-sans text-base text-ink tabular-nums">
        <SkipLink />
        <header className="border-b border-line">
          <div className="mx-auto flex max-w-content items-center px-4 py-3">
            <Link
              href="/"
              aria-label={t("common.home")}
              className="inline-flex min-h-target items-center font-serif text-xl font-semibold text-ink no-underline"
            >
              {t("common.wordmark")}
            </Link>
          </div>
        </header>
        <div id="main" tabIndex={-1} className="flex-1 outline-none">
          <NextIntlClientProvider>{children}</NextIntlClientProvider>
        </div>
        <footer className="mt-12 border-t border-line">
          <div className="mx-auto max-w-content px-4 py-6">
            <p className="text-sm text-ink-muted">
              <a href="https://www.coingecko.com/en/api" className="text-ink-muted underline underline-offset-2 hover:text-ink">
                {t("attribution.text")}
              </a>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
