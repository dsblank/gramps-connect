import { useEffect, useState, useSyncExternalStore } from "react";
import { Button, Code, Group, Modal, Radio, ScrollArea, Stack, Switch, Text, Textarea } from "@mantine/core";
import { getToken } from "../auth/auth";
import { copyText } from "../clipboard";
import { getI18nSnapshot, subscribe as subscribeI18n, suggestionPlaces, suggestions, t } from "../i18n/i18n";
import { suggestionFile } from "../i18n/suggestionFile";
import { currentScreen } from "../store/currentScreen";
import { isDesktopServer } from "../store/desktopTrees";
import {
  feedbackDetails, feedbackForm, formLink, githubLink, issueBody,
  type Feedback, type FeedbackKind, type FeedbackLink,
} from "../store/feedback";
import { fetchServerMetadata } from "../store/metadataApi";

interface FeedbackDialogProps {
  opened: boolean;
  onClose: () => void;
  /** What it starts on: "translation" from Preferences > Language. */
  initialKind?: FeedbackKind;
}

/** Help > Send Feedback: report a problem, suggest an improvement or send
 * translations to the developers. Opens a private form or a public GitHub
 * issue in a new tab, filled in (see store/feedback.ts); this server isn't
 * involved. What's typed stays until the page is reloaded, in case the
 * other page needed an account after all. */
export function FeedbackDialog({ opened, onClose, initialKind = "problem" }: FeedbackDialogProps) {
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const [kind, setKind] = useState<FeedbackKind>(initialKind);
  const [message, setMessage] = useState("");
  const [withDetails, setWithDetails] = useState(true);
  const [details, setDetails] = useState<string[]>([]);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    setStatus(null);
    const show = (metadata: Parameters<typeof feedbackDetails>[0]["metadata"], desktop: boolean) =>
      setDetails(feedbackDetails({
        metadata, desktop, appVersion: __APP_VERSION__, language: lang,
        screen: currentScreen(), browser: navigator.userAgent,
      }));
    void Promise.all([
      // A server that isn't answering may be the very problem being reported.
      getToken().then(fetchServerMetadata).catch(() => null),
      isDesktopServer(),
    ]).then(([metadata, desktop]) => {
      if (!cancelled) show(metadata, desktop);
    });
    return () => {
      cancelled = true;
    };
  }, [opened, lang]);

  const own = suggestions(lang);
  const count = lang === "en" ? 0 : Object.keys(own).length;
  const translating = kind === "translation";
  const feedback: Feedback = {
    kind,
    message,
    language: lang,
    details: withDetails ? details : [],
    ...(translating ? { suggestions: suggestionFile(lang, own, suggestionPlaces(lang)) } : {}),
  };
  const ready = translating ? count > 0 : message.trim() !== "";
  const toForm = feedbackForm && formLink(feedback, feedbackForm);
  const toGitHub = githubLink(feedback);

  async function open(link: FeedbackLink) {
    if (link.copy !== null) {
      try {
        await copyText(link.copy);
      } catch (err) {
        setStatus({ text: err instanceof Error ? err.message : String(err), error: true });
        return;
      }
    }
    window.open(link.url, "_blank", "noopener");
    setStatus({
      text: link.copy === null
        ? t("A new tab has opened with your text filled in. Send it from there.")
        : t("Your text was too long to fill in, so it has been copied. Paste it into the page that opened, and send it from there."),
    });
  }

  return (
    <Modal opened={opened} onClose={onClose} title={t("Send Feedback")} size="lg">
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t("This goes to the people who make Gramps Connect, not to whoever looks after this family tree. Please leave out private details about your family.")}
        </Text>
        <Radio.Group
          label={t("What would you like to do?")}
          value={kind}
          onChange={(v) => { setKind(v as FeedbackKind); setStatus(null); }}
        >
          <Stack gap={6} mt={6}>
            <Radio value="problem" label={t("Report a problem")} />
            <Radio value="idea" label={t("Suggest an improvement")} />
            <Radio value="translation" label={t("Send translations")} />
          </Stack>
        </Radio.Group>

        {translating && count === 0 ? (
          <Text size="sm">
            {t("You have no translations to send yet. In Preferences, under Language, choose your language and turn on Help translate. Then turn on Translate in the status bar and click any text in the app to suggest a better wording.")}
          </Text>
        ) : (
          <>
            <Textarea
              autosize
              minRows={translating ? 2 : 4}
              maxRows={12}
              label={
                kind === "problem" ? t("What happened, and what did you expect instead?")
                  : kind === "idea" ? t("What would you like to be able to do?")
                    : t("Anything to add? (optional)")
              }
              value={message}
              onChange={(e) => { setMessage(e.currentTarget.value); setStatus(null); }}
            />
            <Switch
              label={t("Include versions and browser")}
              checked={withDetails}
              onChange={(e) => setWithDetails(e.currentTarget.checked)}
            />
            {ready && (
              <Stack gap={4}>
                <Text size="sm" fw={500}>{t("What will be sent")}</Text>
                <ScrollArea.Autosize mah={180}>
                  <Code block style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{issueBody(feedback)}</Code>
                </ScrollArea.Autosize>
              </Stack>
            )}
            <Stack gap="xs">
              {toForm && (
                <Group gap="sm" wrap="nowrap">
                  <Button style={{ flexShrink: 0 }} disabled={!ready} onClick={() => void open(toForm)}>{t("Send privately")}</Button>
                  <Text size="xs" c="dimmed">
                    {t("Opens a Google form that only the developers can read. No account needed.")}
                  </Text>
                </Group>
              )}
              <Group gap="sm" wrap="nowrap">
                <Button style={{ flexShrink: 0 }} variant={toForm ? "default" : "filled"} disabled={!ready} onClick={() => void open(toGitHub)}>
                  {t("Post on GitHub")}
                </Button>
                <Text size="xs" c="dimmed">
                  {t("Anyone can read it and answer. Needs a free GitHub account.")}
                </Text>
              </Group>
            </Stack>
            {status && <Text size="sm" role="status" c={status.error ? "red" : undefined}>{status.text}</Text>}
          </>
        )}
      </Stack>
    </Modal>
  );
}
