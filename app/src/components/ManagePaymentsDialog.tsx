import { useState } from "react";
import { Alert, Badge, Button, Group, Modal, SegmentedControl, Stack, Text } from "@mantine/core";
import { goToPayments, type HostedPlan } from "../store/hostedPlan";
import type { PlanPrice } from "../store/treeMoves";
import { longDate } from "../store/upcomingAnniversaries";
import { PlanCard, priceText } from "./PlanCard";
import { N_ } from "../i18n/marker";
import { t } from "../i18n/i18n";

const ERRORS: Record<string, string> = {
  plan_too_small: N_("This family tree is too big for this plan."),
  payments_unavailable: N_("The payment service isn't answering. Try again later."),
};

interface ManagePaymentsDialogProps {
  /** Its `payments` must be there. */
  hosted: HostedPlan;
  opened: boolean;
  onClose: () => void;
}

/** The hosted tree's plan, for its owner. Everything about cards happens on
 * Stripe's own pages, which the buttons open in this tab. */
export function ManagePaymentsDialog({ hosted, opened, onClose }: ManagePaymentsDialogProps) {
  const payments = hosted.payments!;
  const [period, setPeriod] = useState<PlanPrice["period"]>(payments.price?.period ?? "month");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function go(what: string, choice?: { plan: string; period: PlanPrice["period"] }) {
    setBusy(what);
    setError("");
    try {
      await goToPayments(choice); // leaves the page, so it stays busy
    } catch (err: any) {
      setError(ERRORS[err.name] ? t(ERRORS[err.name]) : err.message);
      setBusy("");
    }
  }

  const failed = hosted.ends_reason === "failed";
  const cancelled = payments.subscribed && hosted.ends_reason === "cancelled";
  const inTrial = hosted.access === "full" && hosted.ends_reason === "trial" && new Date(hosted.ends!) > new Date();

  let state = "";
  if (failed) {
    state = hosted.access === "full"
      ? t("The last payment didn't go through. Enter another card by {date}.").replace("{date}", longDate(hosted.ends!))
      : t("The last payment didn't go through.");
  } else if (cancelled) {
    state = t("Cancelled. It runs until {date}.").replace("{date}", longDate(hosted.ends!));
  } else if (payments.next_payment) {
    state = t("Next payment: {date}").replace("{date}", longDate(payments.next_payment));
  }

  return (
    <Modal opened={opened} onClose={onClose} title={t("Manage payments")}>
      <Stack gap="md">
        {error && <Alert color="red">{error}</Alert>}
        {payments.subscribed && hosted.plan && (
          <PlanCard
            plan={hosted.plan}
            price={payments.price ? priceText(payments.price) : undefined}
            badge={<Badge>{t("Your plan")}</Badge>}
          >
            <Text size="sm" c={failed || cancelled ? "orange" : undefined}>{state}</Text>
            <Button size="xs" mt="xs" variant={failed ? "filled" : "default"} loading={busy === "portal"} disabled={Boolean(busy)} onClick={() => go("portal")}>
              {failed ? t("Enter another card") : t("Card, invoices or cancel")}
            </Button>
          </PlanCard>
        )}
        {!failed && !cancelled && (
          <>
            {payments.subscribed && <Text size="sm" fw={500}>{t("Change your plan")}</Text>}
            {!payments.subscribed && (
              <Text size="sm">
                {inTrial
                  ? t("Your free trial goes on until {date}. The first payment is taken then.").replace("{date}", longDate(hosted.ends!))
                  : t("The first payment is taken today.")}
              </Text>
            )}
            <SegmentedControl
              value={period}
              onChange={(value) => setPeriod(value as PlanPrice["period"])}
              data={[{ value: "month", label: t("Monthly") }, { value: "year", label: t("Yearly") }]}
            />
            {payments.plans.map((plan) => {
              const price = plan.prices?.find((p) => p.period === period);
              const has = payments.subscribed && plan.id === hosted.plan?.id;
              if (!price || (has && payments.price?.period === period)) return null;
              const first = plan.id === hosted.plan?.id && !payments.subscribed;
              return (
                <PlanCard key={plan.id} plan={plan} price={priceText(price)} badge={first && <Badge>{t("Your plan")}</Badge>}>
                  {plan.fits ? (
                    <Button
                      size="xs"
                      mt="xs"
                      variant={first ? "filled" : "default"}
                      loading={busy === plan.id}
                      disabled={Boolean(busy)}
                      onClick={() => go(plan.id, { plan: plan.id, period })}
                    >
                      {payments.subscribed ? t("Change to this plan") : t("Choose this plan")}
                    </Button>
                  ) : (
                    <Text size="sm" c="orange">{t(ERRORS.plan_too_small)}</Text>
                  )}
                </PlanCard>
              );
            })}
          </>
        )}
        <Text size="xs" c="dimmed">
          {t("You enter your card on a page of Stripe, the payment company. This host never sees it.")}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t("Close")}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
