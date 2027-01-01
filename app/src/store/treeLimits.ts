// A family tree can have a limit on its people and on the size of its media
// files: a plan at a hosting service, or set by whoever runs the server.
// Gramps Web API refuses what would go over it with "Not allowed by people
// quota", which this puts in plain words.
import { t } from "../i18n/i18n";

/** In the round numbers limits are made of (1 GB is 1000 MB). */
export function mediaSize(bytes: number): string {
  const gb = bytes >= 1e9;
  const amount = (bytes / (gb ? 1e9 : 1e6)).toLocaleString(undefined, { maximumFractionDigits: 1 });
  return `${amount} ${gb ? "GB" : "MB"}`;
}

interface PlanLimits {
  max_people: number;
  max_media_bytes: number;
  /** Whether the person can choose another plan. */
  canChange: boolean;
}

let planLimits: PlanLimits | null = null;

/** Told by hostedPlan.ts, to the owner of a tree at a host. Not looked up
 * from here: api.ts uses this file, and hostedPlan.ts needs api.ts. */
export function setPlanLimits(limits: PlanLimits | null): void {
  planLimits = limits;
}

/** The message to show for the server's own, unless it's about a limit. */
export function plainLimitMessage(message: string): string {
  const people = message === "Not allowed by people quota";
  if (!people && message !== "Not allowed by media quota") return message;
  if (!planLimits) {
    return people
      ? t("This would be more people than this family tree may have. Its owner or the site's administrator may be able to raise the limit.")
      : t("This would be more media than this family tree may have. Its owner or the site's administrator may be able to raise the limit.");
  }
  const text = people
    ? t("This would be more than the {limit} people your plan allows.").replace("{limit}", planLimits.max_people.toLocaleString())
    : t("This would be more than the {limit} of media your plan allows.").replace("{limit}", mediaSize(planLimits.max_media_bytes));
  return planLimits.canChange
    ? `${text} ${t("You can choose another plan under Family Trees → Manage payments.")}`
    : text;
}
