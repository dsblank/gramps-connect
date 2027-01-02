import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  Alert, Anchor, Badge, Button, Checkbox, Group, List, Loader, Modal, PasswordInput, Progress, Select, Stack, Text, TextInput,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { confirmDialog } from "../store/confirmDialog";
import { downloadLocalSettings } from "../store/downloadLocalSettings";
import { exportLocalSettings } from "../store/localSettings";
import {
  type MoveStatus, type RegisteredHost,
  checkCode, checkEmailCode, fetchHosts, fetchMoveStatus, forgetMove, hostedTreeUrl, lookAtHost, requestTrial, resumeMove, sendEmailCode, startMove, stopMove,
} from "../store/treeMoves";
import { PlanCard } from "./PlanCard";
import { mediaSize } from "../store/treeLimits";
import { t, N_ } from "../i18n/i18n";
import { tNodes } from "../i18n/tNodes";
import { longDate } from "../store/upcomingAnniversaries";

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
  invalid_email: N_("This email address doesn't look right."),
  wrong_email_code: N_("This isn't the code that was sent to this address, or it is too old."),
  email_failed: N_("The host couldn't send the email. Check the address, or try again later."),
  email_unavailable: N_("The host can't send email at the moment. Try again later."),
  other_email: N_("Use the email address this code was sent to."),
  trial_used: N_("This email address has already been used for a free trial at this host."),
  trials_full: N_("All free trials are taken at the moment. Try again in a few days."),
  already_requested: N_("You have already asked for a free trial. The host answers by email."),
  wrong_password: N_("This password isn't right."),
  too_many_tries: N_("Too many tries. Wait a while and try again."),
  terms_not_agreed: N_("The host's terms have changed. Read them and agree to them again."),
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
  const [hosts, setHosts] = useState<RegisteredHost[] | null>(null);
  const [chosenHost, setChosenHost] = useState(OTHER_HOST);
  const [ownHost, setOwnHost] = useState("");
  const [code, setCode] = useState("");
  const [trialPlan, setTrialPlan] = useState(""); // chosen instead of a code
  const [emailCode, setEmailCode] = useState("");
  const [account, setAccount] = useState({ full_name: "", email: "", username: "", password: "" });
  const [agreedTerms, setAgreedTerms] = useState(""); // the version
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
    fetchHosts().then((found) => {
      setHosts(found);
      setChosenHost(found[0]?.url ?? OTHER_HOST);
    });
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
        {saved.trial_ends && (
          <Text size="sm">
            {t("Your free trial runs until {date}. If you don't continue after that, this family tree is still on this computer.")
              .replace("{date}", longDate(saved.trial_ends))}
          </Text>
        )}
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
          {hosts === null && <Loader size="sm" />}
          {hosts && hosts.length > 0 && <Select
            label={t("Host")}
            allowDeselect={false}
            value={chosenHost}
            onChange={(value) => value && setChosenHost(value)}
            data={[
              ...hosts.map(({ name, url }) => ({ value: url, label: `${name} (${url.replace("https://", "")})` })),
              { value: OTHER_HOST, label: t("Another host") },
            ]}
          />}
          {hosts && chosenHost === OTHER_HOST && (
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
    const field = (key: "full_name" | "email" | "username") => ({
      value: account[key],
      onChange: (event: { currentTarget: HTMLInputElement }) => setAccount({ ...account, [key]: event.currentTarget.value }),
    });
    const chosen = look.plans.find((p) => p.id === trialPlan);
    // The code of an approved trial went to the person's address already.
    const codeWorks = !chosen && Boolean(code) && plan?.fits;
    const trialDays = chosen ? look.trials?.days : plan?.trial_days;
    const email = account.email.trim();
    const mail = status.email?.address === email ? status.email : null;
    const mustConfirm = Boolean(chosen) || (Boolean(look.trials) && !plan?.trial_days);

    let step: ReactNode;
    if (look.version_problem) {
      step = <Alert color="red">{t(ERRORS.version)}</Alert>;
    } else if (chosen && status.requested?.plan === chosen.id) {
      step = (
        <Text size="sm">
          {t("The host has been asked for a free trial of {plan}. The answer comes to {email}, with a code to enter here.")
            .replace("{plan}", chosen.name)
            .replace("{email}", status.requested.email)}
        </Text>
      );
    } else if (!chosen && !codeWorks) {
      step = (
        <>
          {plan && !plan.fits && <Alert color="red" title={plan.name}>{t(ERRORS.too_big)}</Alert>}
          {look.plans.map((p) => (
            <PlanCard key={p.id} plan={p} badge={p.id === look.smallest && <Badge>{t("Smallest that fits")}</Badge>}>
              {!p.fits && <Text size="sm" c="orange">{t(ERRORS.too_big)}</Text>}
              {p.fits && p.trial && (look.trials?.open || p.trial === "ask") && (
                <Button size="xs" mt="xs" variant={p.id === look.smallest ? "filled" : "default"} onClick={() => setTrialPlan(p.id)}>
                  {p.trial === "ask"
                    ? t("Ask for a free trial")
                    : t("Start free trial")}
                </Button>
              )}
            </PlanCard>
          ))}
          {look.plans.length > 0 && !look.smallest && (
            <Text size="sm" c="orange">{t("This family tree is too big for every plan listed here.")}</Text>
          )}
          {look.trials && !look.trials.open && <Text size="sm" c="orange">{t(ERRORS.trials_full)}</Text>}
          <form onSubmit={submit(() => checkCode(look.host, code))}>
            <Group align="flex-end">
              <TextInput
                autoFocus={!look.trials}
                label={look.trials ? t("Or enter a code from the host") : t("Your code")}
                value={code}
                onChange={(event) => setCode(event.currentTarget.value)}
                style={{ flex: 1 }}
              />
              <Button type="submit" variant={look.trials ? "default" : "filled"} disabled={!code.trim()} loading={busy && status.action === "code"}>
                {t("Continue")}
              </Button>
            </Group>
          </form>
        </>
      );
    } else if (mustConfirm && !mail?.confirmed) {
      step = (
        <>
          <PlanCard plan={chosen ?? plan!} />
          <form onSubmit={submit(() => sendEmailCode(look.host, email))}>
            <Group align="flex-end">
              <TextInput autoFocus label={t("Email")} type="email" autoComplete="email" {...field("email")} style={{ flex: 1 }} />
              <Button type="submit" variant={mail ? "default" : "filled"} disabled={!email} loading={busy && status.action === "email"}>
                {mail ? t("Send it again") : t("Send a code")}
              </Button>
            </Group>
          </form>
          {mail ? (
            <form onSubmit={submit(() => checkEmailCode(look.host, email, emailCode))}>
              <Group align="flex-end">
                <TextInput
                  autoFocus
                  label={t("The six digits sent to {email}").replace("{email}", email)}
                  description={t("Nothing there? Look in the spam folder.")}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={emailCode}
                  onChange={(event) => setEmailCode(event.currentTarget.value)}
                  style={{ flex: 1 }}
                />
                <Button type="submit" disabled={!emailCode.trim()} loading={busy && status.action === "confirm"}>{t("Continue")}</Button>
              </Group>
            </form>
          ) : (
            <Text size="sm" c="dimmed">{t("The host sends you a code, to be sure the address is yours. Nothing of your family tree is sent yet.")}</Text>
          )}
        </>
      );
    } else if (chosen && mail?.trial_used) {
      step = <Alert color="red">{t(ERRORS.trial_used)}</Alert>;
    } else if (chosen?.trial === "ask") {
      step = (
        <>
          <PlanCard plan={chosen} />
          <form onSubmit={submit(() => requestTrial({ host: look.host, plan: chosen.id, email, email_code: emailCode, full_name: account.full_name }))}>
            <Stack gap="sm">
              <Text size="sm">
                {t("The host approves free trials of this plan first. It gets your name, your email address and the size of your family tree, nothing else.")}
              </Text>
              <TextInput autoFocus label={t("Your name")} autoComplete="name" {...field("full_name")} />
              <Group justify="flex-end">
                <Button type="submit" disabled={!account.full_name.trim()} loading={busy}>{t("Ask for a free trial")}</Button>
              </Group>
            </Stack>
          </form>
        </>
      );
    } else {
      const tooShort = account.password.length > 0 && account.password.length < look.min_password_length;
      const complete = Object.values(account).every((value) => value.trim()) && !tooShort
        && agreedTerms === (look.terms_version ?? "");
      step = (
        <>
          <PlanCard plan={chosen ?? plan!}>
            {trialDays && (
              <Text size="sm">
                {t("Free for {n} days from when the copy is finished. No credit card needed.").replace("{n}", String(trialDays))}
              </Text>
            )}
          </PlanCard>
          <form
            onSubmit={submit(() => startMove({
              host: look.host, code: chosen ? "" : code, plan: chosen?.id ?? "", email_code: mustConfirm ? emailCode : "",
              agreed_terms: agreedTerms,
              ...account, settings: mySettings(bringSettings),
            }))}
          >
            <Stack gap="sm">
              <Text size="sm" fw={500}>{t("Your new account at the host")}</Text>
              <TextInput autoFocus label={t("Your name")} autoComplete="name" {...field("full_name")} />
              <TextInput label={t("Email")} type="email" autoComplete="email" readOnly={mustConfirm} {...field("email")} />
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
              {look.terms_version && (
                <Checkbox
                  checked={agreedTerms === look.terms_version}
                  onChange={(event) => setAgreedTerms(event.currentTarget.checked ? look.terms_version! : "")}
                  label={tNodes("I agree to the {terms} of {host}.", {
                    terms: <Anchor inherit href={`${look.host}/hosting/terms`} target="_blank" rel="noopener noreferrer">{t("terms")}</Anchor>,
                    host: look.name,
                  })}
                />
              )}
              <Group justify="flex-end">
                <Button type="submit" disabled={!complete}>{t("Move")}</Button>
              </Group>
            </Stack>
          </form>
        </>
      );
    }

    const back = () => {
      setTrialPlan("");
      setCode("");
      setEmailCode("");
      setAgreedTerms("");
    };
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
        {step}
        {!busy && (
          <Group>
            {(chosen || codeWorks) && <Button size="xs" variant="subtle" onClick={back}>{t("Another plan")}</Button>}
            <Button size="xs" variant="subtle" onClick={() => { back(); run(forgetMove); }}>{t("Another host")}</Button>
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
