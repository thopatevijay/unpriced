// TierBadge and ReasonChip (README §5): icon + label on the tier's tint. Colour groups the tiers into four
// families; the icon shape and the label tell all seven apart, so colour is never the only signal.
import { Icon } from "@/app/_components/Icon";
import type { PriceTier } from "@/core/pricing/types";
import { reasonIcon, reasonText, TIER_CLASS, TIER_ICON, tierLabel } from "./fix-view";

export function TierBadge({ tier, testId }: { tier: PriceTier; testId?: string }) {
  return (
    <span
      data-testid={testId}
      data-tier={tier}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xs border py-0.5 pr-2 pl-1.5 text-sm font-semibold ${TIER_CLASS[tier]}`}
    >
      <Icon name={TIER_ICON[tier]} />
      {tierLabel(tier)}
    </span>
  );
}

/** The reason after a needs_review badge: reason icon + label, in the needs-review ink. */
export function ReasonChip({ reason }: { reason: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-tier-needs-review" data-reason={reason}>
      <Icon name={reasonIcon(reason)} />
      {reasonText(reason).label}
    </span>
  );
}
