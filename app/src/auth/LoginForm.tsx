import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Center, Paper, Stack, Group, Image, Title, TextInput, Button, Text, Anchor, Loader } from "@mantine/core";
import { login } from "./auth";
import { createFirstAccount, requestFirstAccountToken, requestPasswordReset } from "../store/api";
import { isDesktopServer } from "../store/desktopTrees";
import { fetchServerFeatures } from "../store/serverFeatures";
import logo from "../assets/icons/gramps-connect-logo.svg";
import { PasswordField } from "../components/PasswordField";
import { t } from "../i18n/i18n";
import { PROJECT_HOME_URL } from "../config";

/** The front door: the sign-in form, or -- on a server where no one has an
 * account yet -- the form that creates the first one. */
export function LoginForm() {
  // undefined while asking the server whether anyone has an account yet.
  const [needsFirstAccount, setNeedsFirstAccount] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    requestFirstAccountToken().then((token) => {
      if (!cancelled) setNeedsFirstAccount(token !== null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  let form: ReactNode;
  if (needsFirstAccount === undefined) {
    form = (
      <Center h={120}>
        <Loader size="sm" />
      </Center>
    );
  } else if (needsFirstAccount) {
    form = <FirstAccountForm onTaken={() => setNeedsFirstAccount(false)} />;
  } else {
    form = <SignInForm />;
  }

  return (
    <Center mih="100vh">
      <Stack gap="sm" align="center">
        <Paper withBorder shadow="sm" radius="md" p="xl" w={360}>
          <Stack gap="md">
            <Group gap="xs" justify="center">
              <Image src={logo} alt="" w={32} h={32} />
              <Title order={3}>{t("Gramps Connect")}</Title>
            </Group>
            {form}
          </Stack>
        </Paper>
        {/* One link to the project's home page, which leads on to the
            documentation, forum, blog and downloads, so someone stuck at
            this page can still find out what Gramps Connect is and where
            to ask for help. Kept to one small line: this page is every
            deployment's front door, self-hosted family servers included. */}
        <Anchor href={PROJECT_HOME_URL} target="_blank" rel="noopener" size="sm" c="dimmed">
          {t("About Gramps Connect")}
        </Anchor>
      </Stack>
    </Center>
  );
}

function SignInForm() {
  const [forgot, setForgot] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sendsEmail, setSendsEmail] = useState(false);
  useEffect(() => {
    let live = true;
    fetchServerFeatures().then(({ email }) => { if (live) setSendsEmail(email); });
    return () => { live = false; };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(username, password);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (forgot) return <ForgotPasswordForm typed={username} onBack={() => setForgot(false)} />;

  return (
    <form onSubmit={handleSubmit}>
      <Stack gap="md">
        <TextInput
          label={t("Username")}
          value={username}
          onChange={(e) => setUsername(e.currentTarget.value)}
          autoFocus
        />
        <PasswordField
          label={t("Password")}
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
        />
        {error && <Text size="sm" c="red">{error}</Text>}
        <Button type="submit" loading={submitting} fullWidth>
          {t("Sign in")}
        </Button>
        {sendsEmail && (
          <Anchor component="button" type="button" size="sm" ta="center" onClick={() => setForgot(true)}>
            {t("Forgot password?")}
          </Anchor>
        )}
      </Stack>
    </form>
  );
}

/** Asks the server to email a link for choosing a new password. It answers
 * the same whether or not there is such an account, or an email address for
 * it, so the page says what to do if nothing arrives. */
function ForgotPasswordForm({ typed, onBack }: { typed: string; onBack: () => void }) {
  const [username, setUsername] = useState(typed);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await requestPasswordReset(username.trim());
      setSent(true);
    } catch {
      setError(t("The email couldn't be sent. Try again in a few minutes."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <Stack gap="md">
        {sent ? (
          <Text size="sm" role="status">
            {t("If this account has an email address, a link for choosing a new password is on its way. It works for one hour. If nothing arrives, look in your spam folder, or ask the owner of the family tree.")}
          </Text>
        ) : (
          <>
            <Text size="sm">
              {t("Enter your username, and we'll email you a link for choosing a new password.")}
            </Text>
            <TextInput
              label={t("Username")}
              value={username}
              onChange={(e) => setUsername(e.currentTarget.value)}
              autoComplete="username"
              autoFocus
            />
            {error && <Text size="sm" c="red">{error}</Text>}
            <Button type="submit" loading={submitting} disabled={username.trim() === ""} fullWidth>
              {t("Send email")}
            </Button>
          </>
        )}
        <Anchor component="button" type="button" size="sm" ta="center" onClick={onBack}>
          {t("Back to sign in")}
        </Anchor>
      </Stack>
    </form>
  );
}

/** Shown only while the server has no accounts at all: whoever fills this in
 * becomes its administrator, then is signed in. The one-time token is asked
 * for on submit rather than on page load, since it expires like any other
 * sign-in token; if none is given, someone created an account in the
 * meantime, and onTaken switches to the sign-in form. */
function FirstAccountForm({ onTaken }: { onTaken: () => void }) {
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // No email on the desktop app: it's for password resets and invitations,
  // and nothing on a person's own computer sends mail. The server stores
  // the account without one.
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    let live = true;
    isDesktopServer().then((d) => { if (live) setDesktop(d); });
    return () => { live = false; };
  }, []);

  const mismatch = repeat !== "" && repeat !== password;
  const ready = username.trim() !== "" && (desktop || email.trim() !== "") && password !== "" && repeat === password;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setError(null);
    setSubmitting(true);
    try {
      const token = await requestFirstAccountToken();
      if (token === null) {
        onTaken();
        return;
      }
      await createFirstAccount(token, {
        username: username.trim(),
        password,
        email: desktop ? "" : email.trim(),
        fullName: fullName.trim(),
      });
      await login(username.trim(), password);
    } catch (err: any) {
      setError(err.message ?? String(err));
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <Stack gap="md">
        <Text size="sm">
          {desktop
            ? t("Welcome! Make up a username and password for Gramps Connect on this computer.")
            : t("Welcome! No one has an account here yet. Create the administrator account: you'll use it to create family trees and invite others.")}
        </Text>
        <TextInput
          label={t("Username")}
          value={username}
          onChange={(e) => setUsername(e.currentTarget.value)}
          autoComplete="username"
          required
          autoFocus
        />
        <TextInput
          label={t("Your name")}
          value={fullName}
          onChange={(e) => setFullName(e.currentTarget.value)}
          autoComplete="name"
        />
        {!desktop && (
          <TextInput
            label={t("Email")}
            description={t("For resetting your password if you forget it.")}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
            autoComplete="email"
            required
          />
        )}
        <PasswordField
          label={t("Password")}
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          autoComplete="new-password"
          required
        />
        <PasswordField
          label={t("Repeat password")}
          value={repeat}
          onChange={(e) => setRepeat(e.currentTarget.value)}
          autoComplete="new-password"
          error={mismatch ? t("The passwords don't match.") : undefined}
          required
        />
        {error && <Text size="sm" c="red">{error}</Text>}
        <Button type="submit" loading={submitting} disabled={!ready} fullWidth>
          {t("Create account")}
        </Button>
      </Stack>
    </form>
  );
}
