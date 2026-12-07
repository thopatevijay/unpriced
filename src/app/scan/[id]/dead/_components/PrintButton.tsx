"use client";
// "Print or save as PDF" (dead-tokens.md `PrintButton`): opens the browser's print dialog; the print stylesheet
// lays the record out on one page. Hidden in print.
import { Icon } from "@/app/_components/Icon";
import { t } from "@/app/lib/messages";

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      data-testid="dead-print"
      className="no-print inline-flex min-h-target items-center gap-2 justify-self-start rounded-md bg-primary px-4 font-medium text-on-primary hover:bg-primary-hover"
    >
      <Icon name="state-reading" />
      {t("deadTokens.record.print")}
    </button>
  );
}
