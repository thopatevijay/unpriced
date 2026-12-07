// Error states of the dead-token screens (dead-tokens.md "States"): "Couldn't load the records. Try again." with a
// retry link, and "This scan has no record for this token." for an unknown mint.
import Link from "next/link";
import { Banner } from "@/app/_components/Banner";
import { t } from "@/app/lib/messages";
import { Attribution } from "./parts";

export function LoadError({ title, retryHref, notFoundFor }: { title: string; retryHref: string; notFoundFor?: string }) {
  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8 pb-12" data-testid="dead-error">
      <h1 className="font-serif text-2xl lg:text-3xl">{t(title)}</h1>
      {notFoundFor ? (
        <Banner tone="error" title={t("deadTokens.error.notFound")} role="alert">
          <Link href={notFoundFor} className="inline-flex min-h-target items-center">
            {t("deadTokens.record.backToList")}
          </Link>
        </Banner>
      ) : (
        <Banner tone="error" title={t("deadTokens.error.load")} role="alert">
          <a href={retryHref} className="inline-flex min-h-target items-center">
            {t("deadTokens.error.retry")}
          </a>
        </Banner>
      )}
      <Attribution />
    </main>
  );
}
