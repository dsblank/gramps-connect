import { Stack, Text } from "@mantine/core";
import { useSection } from "../useSection";
import { SectionShell } from "./shared";
import { displayDate } from "../summary";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

interface Address {
  street?: string;
  locality?: string;
  city?: string;
  county?: string;
  state?: string;
  country?: string;
  postal?: string;
  phone?: string;
  date?: unknown;
  private?: boolean;
}

function formatAddress(a: Address): string {
  return [a.street, a.locality, a.city, a.county, a.state, a.postal, a.country].filter(Boolean).join(", ");
}

/** AddressBase.address_list (Person, Repository) -- inline structured data,
 * not a reference to another Gramps object. Not clickable. */
export function AddressesSection({ view, detail }: SectionProps) {
  const section = useSection(view.key, "addresses");
  const addresses = (detail.address_list as Address[] | undefined) ?? [];
  if (addresses.length === 0) return null;
  return (
    <SectionShell label={t("Addresses")} {...section.shell(addresses.length)}>
      {addresses.map((addr, i) => (
        <Stack key={i} gap={0}>
          <Text size="md">{formatAddress(addr)}{addr.private ? " 🔒" : ""}</Text>
          {displayDate(addr.date) && <Text size="sm" c="dimmed">{displayDate(addr.date)}</Text>}
          {addr.phone && <Text size="sm" c="dimmed">{t("Phone")}: {addr.phone}</Text>}
        </Stack>
      ))}
    </SectionShell>
  );
}
