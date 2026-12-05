// Status banners (docs/design/specimen.html "banner"): icon + title + body on a status tint with a 4 px
// leading edge. Tone is carried by the icon shape and the words as well as the colour.
import type { ReactNode, Ref } from "react";
import { Icon, type IconName } from "./Icon";

export type BannerTone = "success" | "warning" | "error" | "info";

const TONE: Record<BannerTone, { box: string; icon: string; iconName: IconName }> = {
  success: { box: "bg-success-bg border-success-line", icon: "text-success", iconName: "status-success" },
  warning: { box: "bg-warning-bg border-warning-line", icon: "text-warning", iconName: "status-warning" },
  error: { box: "bg-error-bg border-error-line", icon: "text-error", iconName: "status-error" },
  info: { box: "bg-info-bg border-info-line", icon: "text-ink", iconName: "state-reading" },
};

export interface BannerProps {
  tone: BannerTone;
  title: string;
  children?: ReactNode;
  role?: "alert" | "status";
  icon?: IconName;
  headingRef?: Ref<HTMLHeadingElement>;
  headingLevel?: 2 | 3;
  testId?: string;
}

export function Banner({ tone, title, children, role, icon, headingRef, headingLevel = 2, testId }: BannerProps) {
  const s = TONE[tone];
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div role={role} data-testid={testId} className={`grid grid-cols-[1.25rem_1fr] gap-x-3 gap-y-1 rounded-md border border-l-4 p-4 ${s.box}`}>
      <span className={`mt-1 ${s.icon}`}>
        <Icon name={icon ?? s.iconName} />
      </span>
      <Heading ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="text-base font-semibold text-ink">
        {title}
      </Heading>
      {children ? <div className="col-start-2 max-w-measure text-ink">{children}</div> : null}
    </div>
  );
}
