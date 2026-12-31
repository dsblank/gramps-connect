import type { ReactNode } from "react";
import { Card, Group, Text } from "@mantine/core";
import type { HostingPlan, PlanPrice } from "../store/treeMoves";
import { intlLocale } from "../store/upcomingAnniversaries";
import { t } from "../i18n/i18n";

/** In the round numbers plans are made of (1 GB is 1000 MB). */
export function mediaSize(bytes: number): string {
  const gb = bytes >= 1e9;
  const amount = (bytes / (gb ? 1e9 : 1e6)).toLocaleString(undefined, { maximumFractionDigits: 1 });
  return `${amount} ${gb ? "GB" : "MB"}`;
}

function limits(plan: HostingPlan): string {
  return t("Up to {people} people and {size} of media")
    .replace("{people}", plan.max_people.toLocaleString())
    .replace("{size}", mediaSize(plan.max_media_bytes));
}

export function money({ amount, currency }: PlanPrice): string {
  try {
    return new Intl.NumberFormat(intlLocale(), { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${amount} ${currency}`;
  }
}

export function priceText(price: PlanPrice): string {
  return price.period === "year"
    ? t("{year} a year").replace("{year}", money(price))
    : t("{month} a month").replace("{month}", money(price));
}

function prices(plan: HostingPlan): string {
  const [month, year] = (plan.prices ?? (plan.price ? [plan.price] : [])).map(money);
  if (!month) return "";
  return year
    ? t("{month} a month, or {year} a year").replace("{month}", month).replace("{year}", year)
    : t("{month} a month").replace("{month}", month);
}

export function PlanCard({ plan, badge, price, children }: {
  plan: HostingPlan;
  badge?: ReactNode;
  /** Instead of all its prices. */
  price?: string;
  children?: ReactNode;
}) {
  return (
    <Card withBorder padding="sm">
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm" fw={500}>{plan.name}</Text>
        {badge}
      </Group>
      {plan.description && <Text size="sm">{plan.description}</Text>}
      <Text size="sm" c="dimmed">{limits(plan)}</Text>
      {(price || plan.price) && <Text size="sm">{price ?? prices(plan)}</Text>}
      {children}
    </Card>
  );
}
