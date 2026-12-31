import { useEffect, useState } from "react";
import { Alert, Anchor, Button, Text } from "@mantine/core";
import { fetchHostedPlan, type HostedPlan } from "../store/hostedPlan";
import { longDate } from "../store/upcomingAnniversaries";
import { MakeBackupDialog } from "./MakeBackupDialog";
import { t } from "../i18n/i18n";

const DAY = 24 * 60 * 60 * 1000;
const NOTICE_DAYS = 7; // from when the host's first reminder is sent

/** At the top of Home at a host, when a free trial ends soon or has ended.
 * The owner of a read-only tree has a Member's role, without the Family
 * Trees menu's Make Backup, but may still download everything: from here. */
export function HostedPlanNotice() {
  const [plan, setPlan] = useState<HostedPlan | null>(null);
  const [backupOpened, setBackupOpened] = useState(false);

  useEffect(() => {
    let stopped = false;
    fetchHostedPlan()
      .then((found) => !stopped && setPlan(found))
      .catch(() => {}); // asked again next time
    return () => {
      stopped = true;
    };
  }, []);

  if (!plan) return null;
  const readOnly = plan.access === "read_only";
  const ends = plan.trial_ends;
  const endsSoon = !readOnly && ends && new Date(ends).getTime() - Date.now() < NOTICE_DAYS * DAY;
  if (!readOnly && !(plan.owner && endsSoon)) return null;

  if (!plan.owner) {
    return (
      <Alert mb="md" variant="light" color="orange">
        <Text size="sm">{t("At the moment, this family tree can be looked at but not changed.")}</Text>
      </Alert>
    );
  }

  const [before, after] = t("To keep this family tree online, write to {email}.").split("{email}");
  return (
    <Alert mb="md" variant="light" color="orange">
      <Text size="sm">
        {readOnly
          ? t("Your free trial has ended. This family tree can be looked at but not changed.")
          : t("Your free trial runs until {date}. After that, this family tree can be looked at but not changed.").replace("{date}", longDate(ends!))}
      </Text>
      {readOnly && plan.switched_off && (
        <Text size="sm">
          {t("On {date} it is switched off. Nothing is deleted.").replace("{date}", longDate(plan.switched_off))}
        </Text>
      )}
      {plan.contact_email && (
        <Text size="sm">
          {before}
          <Anchor size="sm" href={`mailto:${plan.contact_email}`}>{plan.contact_email}</Anchor>
          {after}
        </Text>
      )}
      <Button mt="xs" size="xs" variant="default" onClick={() => setBackupOpened(true)}>{t("Make Backup…")}</Button>
      <MakeBackupDialog opened={backupOpened} onClose={() => setBackupOpened(false)} />
    </Alert>
  );
}
