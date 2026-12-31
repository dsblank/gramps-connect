import { useEffect, useState, useSyncExternalStore } from "react";
import { Alert, Anchor, Button, Group, Text } from "@mantine/core";
import { backFromPaying, getHostedPlan, loadHostedPlan, subscribeHostedPlan, type HostedPlan } from "../store/hostedPlan";
import { longDate } from "../store/upcomingAnniversaries";
import { MakeBackupDialog } from "./MakeBackupDialog";
import { ManagePaymentsDialog } from "./ManagePaymentsDialog";
import { t } from "../i18n/i18n";

const DAY = 24 * 60 * 60 * 1000;
const NOTICE_DAYS = 7; // from when the host's first reminder is sent

function whatHappens({ access, ends, ends_reason }: HostedPlan): string {
  if (access === "read_only") {
    if (ends_reason === "failed") return t("The last payment didn't go through. This family tree can be looked at but not changed.");
    if (ends_reason === "cancelled") return t("Your plan has ended. This family tree can be looked at but not changed.");
    return t("Your free trial has ended. This family tree can be looked at but not changed.");
  }
  let text = t("Your free trial runs until {date}. After that, this family tree can be looked at but not changed.");
  if (ends_reason === "failed") {
    text = t("The last payment didn't go through. After {date}, this family tree can be looked at but not changed.");
  } else if (ends_reason === "cancelled") {
    text = t("Your plan runs until {date}. After that, this family tree can be looked at but not changed.");
  }
  return text.replace("{date}", longDate(ends!));
}

/** At the top of Home at a host, when a free trial or a plan ends soon or
 * has ended, or a payment failed. The owner of a read-only tree has a
 * Member's role, without the Family Trees menu, but may still download
 * everything and pay: from here. */
export function HostedPlanNotice() {
  const plan = useSyncExternalStore(subscribeHostedPlan, getHostedPlan);
  const [backupOpened, setBackupOpened] = useState(false);
  const [paymentsOpened, setPaymentsOpened] = useState(false);

  useEffect(() => {
    loadHostedPlan()
      // Back from Stripe: show what came of it.
      .then(() => getHostedPlan()?.payments && backFromPaying() && setPaymentsOpened(true))
      .catch(() => {}); // asked again next time
  }, []);

  if (!plan) return null;
  const readOnly = plan.access === "read_only";

  if (!plan.owner) {
    return readOnly ? (
      <Alert mb="md" variant="light" color="orange">
        <Text size="sm">{t("At the moment, this family tree can be looked at but not changed.")}</Text>
      </Alert>
    ) : null;
  }

  const endsSoon = plan.ends && (plan.ends_reason === "failed" || new Date(plan.ends).getTime() - Date.now() < NOTICE_DAYS * DAY);
  const [before, after] = t("To keep this family tree online, write to {email}.").split("{email}");
  return (
    <>
      {(readOnly || endsSoon) && (
        <Alert mb="md" variant="light" color="orange">
          <Text size="sm">{whatHappens(plan)}</Text>
          {readOnly && plan.switched_off && (
            <Text size="sm">
              {t("On {date} it is switched off. Nothing is deleted.").replace("{date}", longDate(plan.switched_off))}
            </Text>
          )}
          {!plan.payments && plan.contact_email && (
            <Text size="sm">
              {before}
              <Anchor size="sm" href={`mailto:${plan.contact_email}`}>{plan.contact_email}</Anchor>
              {after}
            </Text>
          )}
          <Group mt="xs" gap="xs">
            {plan.payments && <Button size="xs" onClick={() => setPaymentsOpened(true)}>{t("Manage payments")}</Button>}
            <Button size="xs" variant="default" onClick={() => setBackupOpened(true)}>{t("Make Backup…")}</Button>
          </Group>
        </Alert>
      )}
      <MakeBackupDialog opened={backupOpened} onClose={() => setBackupOpened(false)} />
      {plan.payments && <ManagePaymentsDialog hosted={plan} opened={paymentsOpened} onClose={() => setPaymentsOpened(false)} />}
    </>
  );
}
