"use client";
// "Skip to content" (WCAG 2.4.1). It moves focus to #main without adding a `#main` history entry: the fix list keeps
// its view in the URL and closes the receipt drawer with history.back(), which a hash entry in between would break.
// Without JavaScript the plain anchor still works.
import { t } from "@/app/lib/messages";

export function SkipLink() {
  return (
    <a
      href="#main"
      onClick={(e) => {
        const main = document.getElementById("main");
        if (!main) return;
        e.preventDefault();
        main.focus();
      }}
      className="sr-only rounded-sm bg-surface px-4 py-2 text-link focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-10"
    >
      {t("common.skipLink")}
    </a>
  );
}
