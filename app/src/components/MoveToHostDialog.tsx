import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  Alert, Badge, Button, Card, Checkbox, Group, List, Loader, Modal, PasswordInput, Progress, Select, Stack, Text, TextInput,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { confirmDialog } from "../store/confirmDialog";
import { downloadLocalSettings } from "../store/downloadLocalSettings";
import { exportLocalSettings } from "../store/localSettings";
import {
  type HostingPlan, type MoveStatus, KNOWN_HOSTS,
  checkCode, fetchMoveStatus, forgetMove, hostedTreeUrl, lookAtHost, resumeMove, startMove, stopMove,
} from "../store/treeMoves";
import { t, N_ } from "../i18n/i18n";

/** The choice that lets an address be entered. */
const OTHER_HOST = "other";

const POLL_MS = 1000;
const POLL_CLOSED_MS = 5000;

/** The errors a person can do something about, in their language; the
 * server's own English text for the rest. */
const ERRORS: Record<string, string> = {
  stopped: N_("Stopped. You can carry on where it left off."),
  bad_address: N_("This isn't a web address that is safe to use. It should start with https://"),
  not_a_host: N_("This address doesn't offer hosting for Gramps Connect."),
  no_answer: N_("The connection failed. Check the address and your internet connection, then try again."),
  unknown_code: N_("This code isn't known at this host."),
  code_expired: N_("This code has expired."),
  code_used_up: N_("This code has already been used."),
  username_taken: N_("This username is already taken at this host. Choose another one."),
  wrong_password: N_("This password isn't right."),
  too_many_tries: N_("Too many tries. Wait a while and try again."),
  too_big: N_("This family tree is too big for this plan."),
  version: N_("The host uses an older version of Gramps than this app, so it can't take this family tree yet."),
};

const STAGES: Record<string, string> = {
  records: N_("Sending the records…"),
  settings: N_("Sending the preferences…"),
  media: N_("Sending the media files…"),
};

function errorText(error: { code: string; message: string }): string {
  return ERRORS[error.code] ? t(ERRORS[error.code]) : error.message;
}

function copiedText(saved: { host: string; username: string }): string {
  return t("This family tree has been copied to {host}. Sign in there as {username}.")
    .replace("{host}", saved.host)
    .replace("{username}", saved.username);
}

/** In the round numbers plans are made of (1 GB is 1000 MB). */
function mediaSize(bytes: number): string {
  const gb = bytes >= 1e9;
  const amount = (bytes / (gb ? 1e9 : 1e6)).toLocaleString(undefined, { maximumFractionDigits: 1 });
  return `${amount} ${gb ? "GB" : "MB"}`;
}

function limits(plan: HostingPlan): string {
  return t("Up to {people} people and {size} of media")
    .replace("{people}", plan.max_people.toLocaleString())
    .replace("{size}", mediaSize(plan.max_media_bytes));
}

function PlanCard({ plan, badge }: { plan: HostingPlan; badge?: ReactNode }) {
  return (
    <Card withBorder padding="sm">
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm" fw={500}>{plan.name}</Text>
        {badge}
      </Group>
      {plan.description && <Text size="sm">{plan.description}</Text>}
      <Text size="sm" c="dimmed">{limits(plan)}</Text>
      {plan.price && <Text size="sm">{`${plan.price.amount} ${plan.price.currency} / ${plan.price.period}`}</Text>}
    </Card>
  );
}

function mySettings(include: boolean) {
  if (!include) return null;
  try {
    return exportLocalSettings();
  } catch {
    return null; // a browser that doesn't keep any
  }
}

/** Family Trees > Move to a Host… (desktop app only): copies this tree to a
 * hosting service. The desktop server does it in the background
 * (standalone/tree_moves.py), so closing this dialog doesn't stop it, and
 * opening it again shows how far it is. */
export function MoveToHostDialog({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [status, setStatus] = useState<MoveStatus | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [lostContact, setLostContact] = useState(false);
  const [chosenHost, setChosenHost] = useState(KNOWN_HOSTS[0]);
  const [ownHost, setOwnHost] = useState("");
  const [code, setCode] = useState("");
  const [account, setAccount] = useState({ full_name: "", email: "", username: "", password: "" });
  const [bringSettings, setBringSettings] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setStatus(await fetchMoveStatus());
      setLostContact(false);
    } catch {
      setLostContact(true); // quit, or restarting: asked again while busy
    }
  }, []);

  useEffect(() => {
    if (!opened) return;
    setFailure(null);
    refresh();
  }, [opened, refresh]);

  const busy = status?.busy ?? false;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(refresh, opened ? POLL_MS : POLL_CLOSED_MS);
    return () => clearInterval(timer);
  }, [opened, busy, refresh]);

  // A move goes on after the dialog is closed: say how it ended.
  const wasSending = useRef(false);
  useEffect(() => {
    if (!status) return;
    const sendingNow = status.busy && (status.action === "start" || status.action === "resume");
    if (wasSending.current && !sendingNow && !opened) {
      if (status.error) notifications.show({ color: "red", title: t("Move to a Host"), message: errorText(status.error), autoClose: false });
      else if (status.saved?.stage === "done") notifications.show({ message: copiedText(status.saved), autoClose: false });
    }
    wasSending.current = sendingNow;
  }, [status, opened]);

  async function run(step: () => Promise<void>) {
    setFailure(null);
    try {
      await step();
    } catch (err: any) {
      setFailure(err.message ?? String(err));
    }
    await refresh();
  }

  const submit = (step: () => Promise<void>) => (event: FormEvent) => {
    event.preventDefault();
    run(step);
  };

  async function startOver() {
    const ok = await confirmDialog(
      t("Forget this move and start with a new one? What is already at the host stays there."),
      t("Start over"),
    );
    if (ok) await run(forgetMove);
  }

  const { look, plan, saved, progress } = status ?? {};
  const sending = busy && (status?.action === "start" || status?.action === "resume");
  const settingsBox = (
    <Checkbox
      checked={bringSettings}
      onChange={(event) => setBringSettings(event.currentTarget.checked)}
      label={t("Bring this browser's settings along")}
      description={t("Layout, column widths, window positions, search sites and drafts. You are asked about them when you first sign in there.")}
    />
  );

  let content: ReactNode;
  if (!status) {
    content = lostContact ? null : <Loader size="sm" />;
  } else if (status.other) {
    content = <Text size="sm">{t("Another family tree is being moved. This one can follow when it's finished.")}</Text>;
  } else if (sending) {
    const total = progress?.total ?? 0;
    content = (
      <>
        <Text size="sm">{t(STAGES[progress?.stage ?? "records"])}</Text>
        <Progress value={total ? (100 * (progress?.done ?? 0)) / total : 100} animated />
        {progress?.stage === "media" && (
          <Text size="sm" c="dimmed">
            {t("{done} of {total} files").replace("{done}", progress.done.toLocaleString()).replace("{total}", total.toLocaleString())}
          </Text>
        )}
        <Text size="sm" c="dimmed">
          {t("You can close this window and keep using Gramps Connect. If you quit it, open this window again later to carry on.")}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => run(stopMove)}>{t("Stop")}</Button>
          <Button onClick={onClose}>{t("Close")}</Button>
        </Group>
      </>
    );
  } else if (saved?.stage === "done") {
    const problems = saved.media_problems ?? [];
    content = (
      <>
        <Text size="sm">
          {copiedText(saved)}
        </Text>
        <Text size="sm">{t("The copy on this computer hasn't changed. From now on, changes to one copy don't reach the other.")}</Text>
        {problems.length > 0 && (
          <Alert color="yellow" title={t("These media files could not be sent")}>
            <List size="sm">
              {problems.map((p) => <List.Item key={p.handle}>{`${p.gramps_id}: ${p.path}`}</List.Item>)}
            </List>
          </Alert>
        )}
        {saved.settings_too_big && (
          <Alert color="yellow">
            <Stack gap="xs" align="flex-start">
              <Text size="sm">
                {t("This browser's settings were too big to send. Export them here, then import them there in Preferences > General.")}
              </Text>
              <Button size="xs" variant="default" onClick={downloadLocalSettings}>{t("Export settings")}</Button>
            </Stack>
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" onClick={startOver}>{t("Start over")}</Button>
          <Button component="a" href={hostedTreeUrl(saved)} target="_blank" rel="noopener noreferrer">
            {t("Open my hosted tree")}
          </Button>
        </Group>
      </>
    );
  } else if (saved) {
    content = (
      <form onSubmit={submit(() => resumeMove(account.password, mySettings(bringSettings)))}>
        <Stack gap="md">
          <Text size="sm">
            {t("The move to {host} isn't finished. What has arrived there isn't sent again.").replace("{host}", saved.host)}
          </Text>
          <PasswordInput
            autoFocus
            data-autofocus
            label={t("Password for {username} at the host").replace("{username}", saved.username)}
            value={account.password}
            onChange={(event) => setAccount({ ...account, password: event.currentTarget.value })}
          />
          {settingsBox}
          <Group justify="space-between">
            <Button variant="subtle" onClick={startOver}>{t("Start over")}</Button>
            <Button type="submit" disabled={!account.password}>{t("Carry on")}</Button>
          </Group>
        </Stack>
      </form>
    );
  } else if (!look) {
    const host = chosenHost === OTHER_HOST ? ownHost.trim() : chosenHost;
    content = (
      <form onSubmit={submit(() => lookAtHost(host))}>
        <Stack gap="md">
          <Text size="sm">
            {t("Copies this family tree to a hosting service, so that your family can use it from anywhere. The tree on this computer stays as it is.")}
          </Text>
          <Select
            label={t("Host")}
            allowDeselect={false}
            value={chosenHost}
            onChange={(value) => value && setChosenHost(value)}
            data={[
              ...KNOWN_HOSTS.map((url) => ({ value: url, label: url })),
              { value: OTHER_HOST, label: t("Another host") },
            ]}
          />
          {chosenHost === OTHER_HOST && (
            <TextInput
              autoFocus
              label={t("Address of the host")}
              placeholder="https://"
              value={ownHost}
              onChange={(event) => setOwnHost(event.currentTarget.value)}
            />
          )}
          <Group justify="flex-end">
            <Button type="submit" disabled={!host} loading={busy}>{t("Continue")}</Button>
          </Group>
        </Stack>
      </form>
    );
  } else {
    const tooShort = account.password.length > 0 && account.password.length < look.min_password_length;
    const complete = Object.values(account).every((value) => value.trim()) && !tooShort;
    const field = (key: "full_name" | "email" | "username") => ({
      value: account[key],
      onChange: (event: { currentTarget: HTMLInputElement }) => setAccount({ ...account, [key]: event.currentTarget.value }),
    });
    content = (
      <>
        <Text size="sm" fw={500}>{look.name}</Text>
        <Text size="sm">
          {t("{tree}: {people} people, {files} media files ({size})")
            .replace("{people}", look.size.people.toLocaleString())
            .replace("{files}", look.size.media.toLocaleString())
            .replace("{size}", mediaSize(look.size.media_bytes))
            .replace("{tree}", look.size.name)}
        </Text>
        {look.version_problem ? (
          <Alert color="red">{t(ERRORS.version)}</Alert>
        ) : !plan?.fits || !code ? (
          <>
            {plan && !plan.fits && <Alert color="red" title={plan.name}>{t(ERRORS.too_big)}</Alert>}
            {look.plans.map((p) => (
              <PlanCard key={p.id} plan={p} badge={p.id === look.smallest && <Badge>{t("Smallest that fits")}</Badge>} />
            ))}
            {look.plans.length > 0 && !look.smallest && (
              <Text size="sm" c="orange">{t("This family tree is too big for every plan listed here.")}</Text>
            )}
            <form onSubmit={submit(() => checkCode(look.host, code))}>
              <Group align="flex-end">
                <TextInput
                  autoFocus
                  data-autofocus
                  label={t("Your code")}
                  value={code}
                  onChange={(event) => setCode(event.currentTarget.value)}
                  style={{ flex: 1 }}
                />
                <Button type="submit" disabled={!code.trim()} loading={busy}>{t("Continue")}</Button>
              </Group>
            </form>
          </>
        ) : (
          <>
            <PlanCard plan={plan} />
            <form onSubmit={submit(() => startMove({ host: look.host, code, ...account, settings: mySettings(bringSettings) }))}>
              <Stack gap="sm">
                <Text size="sm" fw={500}>{t("Your new account at the host")}</Text>
                <TextInput label={t("Your name")} autoComplete="name" {...field("full_name")} />
                <TextInput label={t("Email")} type="email" autoComplete="email" {...field("email")} />
                <TextInput label={t("Username")} autoComplete="off" {...field("username")} />
                <PasswordInput
                  label={t("Password")}
                  autoComplete="new-password"
                  error={tooShort && t("At least {n} characters").replace("{n}", String(look.min_password_length))}
                  value={account.password}
                  onChange={(event) => setAccount({ ...account, password: event.currentTarget.value })}
                />
                {settingsBox}
                <Text size="sm" c="dimmed">
                  {t("Private records and living people are copied too. Other people's accounts and the History are not.")}
                </Text>
                <Group justify="flex-end">
                  <Button type="submit" disabled={!complete}>{t("Move")}</Button>
                </Group>
              </Stack>
            </form>
          </>
        )}
        {!busy && (
          <Group>
            <Button size="xs" variant="subtle" onClick={() => run(forgetMove)}>{t("Another host")}</Button>
          </Group>
        )}
      </>
    );
  }

  return (
    <Modal opened={opened} onClose={onClose} title={t("Move to a Host")} size="lg">
      <Stack gap="md">
        {lostContact && (
          <Alert color="yellow">
            {t("Gramps Connect isn't answering. If you quit it, start it again, then open this window to carry on.")}
          </Alert>
        )}
        {!lostContact && (failure || (status?.error && !busy)) && (
          <Alert color={status?.error?.code === "stopped" ? "blue" : "red"}>
            {failure ?? errorText(status!.error!)}
          </Alert>
        )}
        {content}
      </Stack>
    </Modal>
  );
}
