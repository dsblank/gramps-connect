import { useEffect, useState, useSyncExternalStore } from "react";
import { Anchor, Badge, Button, Group, Modal, Paper, Stack, Switch, Text, Textarea } from "@mantine/core";
import {
  englishFor, getI18nSnapshot, setSuggestion, subscribe as subscribeI18n, suggestions, t,
  translationSource, type TranslationSource,
} from "../i18n/i18n";

/** "Help translate": while on, "Pick text" in the bar, then one click on
 * any text, opens a panel with its
 * English original, its current translation and where that comes from, and
 * a box for a better wording. Suggestions apply straight away and are kept
 * in this browser; "Download my suggestions" saves them as a file in the
 * same shape as the app's own catalog (app/public/lang/app/{lang}.json) to
 * send in, and `node scripts/i18n-extract.mjs --merge FILE` checks them. */

const STORAGE_KEY = "gc.helpTranslate";
const GRAMPS_TRANSLATION_URL = "https://hosted.weblate.org/projects/gramps-project/";

let enabled = (() => {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
})();
const listeners = new Set<() => void>();

function setEnabled(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem(STORAGE_KEY, on ? "1" : "0");
  } catch {
    // Not saved; fine.
  }
  for (const l of listeners) l();
}

function useEnabled(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => enabled,
  );
}

const UI_MARK = "data-help-translate-ui";

/** The text a click landed on: the element's own text, or its placeholder,
 * title or label, looking a few levels up for a wrapper around the text. */
function shownTextAt(target: EventTarget | null): string | null {
  let el = target instanceof Element ? target : null;
  for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
    if (el.closest(`[${UI_MARK}]`)) return null;
    for (const attr of ["placeholder", "title", "aria-label"]) {
      const v = el.getAttribute(attr)?.trim();
      if (v) return v;
    }
    const own = [...el.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (own) return own;
  }
  return null;
}

/** The switch for Settings → Language. */
export function HelpTranslateSwitch() {
  const on = useEnabled();
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  return (
    <Stack gap={4}>
      <Switch
        label={t("Help translate")}
        checked={on && lang !== "en"}
        disabled={lang === "en"}
        onChange={(e) => setEnabled(e.currentTarget.checked)}
      />
      <Text size="xs" c="dimmed" maw={420}>
        {lang === "en"
          ? t("Choose a language other than English first.")
          : t("Press Pick text in the bar, then click any text in the app to suggest a better translation. Your suggestions stay in this browser until you download them.")}
      </Text>
    </Stack>
  );
}

function sourceLabel(source: TranslationSource): string {
  switch (source) {
    case "app": return t("From the app's own translation");
    case "gramps": return t("From Gramps' own translation");
    case "grampsWeb": return t("From Gramps Web's translation");
    case "suggestion": return t("Your suggestion");
    default: return t("Not translated yet");
  }
}

function Candidate({ english }: { english: string }) {
  useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const source = translationSource(english);
  const [text, setText] = useState(t(english) === english ? "" : t(english));
  return (
    <Paper withBorder p="sm">
      <Stack gap="xs">
        <Group gap="xs" justify="space-between">
          <Text size="sm" fw={600}>{english}</Text>
          <Badge variant="light" color={source === "missing" ? "red" : "gray"}>{sourceLabel(source)}</Badge>
        </Group>
        {source === "gramps" && (
          <Text size="xs" c="dimmed">
            {t("This word comes from Gramps' own translation. Fixing it there helps everyone; you can still suggest it here for this app.")}{" "}
            <Anchor size="xs" href={GRAMPS_TRANSLATION_URL} target="_blank" rel="noreferrer">
              {t("Gramps translations")}
            </Anchor>
          </Text>
        )}
        <Textarea
          autosize
          minRows={1}
          label={t("Your suggestion")}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
        />
        <Group gap="xs">
          <Button size="xs" onClick={() => setSuggestion(english, text)} disabled={!text.trim()}>
            {t("Save")}
          </Button>
          {source === "suggestion" && (
            <Button size="xs" variant="default" onClick={() => { setSuggestion(english, ""); setText(""); }}>
              {t("Reset")}
            </Button>
          )}
        </Group>
      </Stack>
    </Paper>
  );
}

function download(lang: string) {
  const blob = new Blob([JSON.stringify(suggestions(lang), null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `translation-suggestions-${lang}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Mounted once at the top of the app. */
export function HelpTranslateHost() {
  const on = useEnabled();
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const [shown, setShown] = useState<string | null>(null);
  // "Pick text" arms the next click only, so everything else keeps working.
  const [armed, setArmed] = useState(false);
  const active = on && lang !== "en";

  useEffect(() => {
    if (!active) return;
    const onClick = (e: MouseEvent) => {
      if (!armed) return;
      const text = shownTextAt(e.target);
      if (text === null) return;
      setArmed(false);
      // Keep the click from also pressing the button it landed on.
      e.preventDefault();
      e.stopPropagation();
      setShown(text);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && armed) setArmed(false);
    };
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey);
    // No keyboard or mouse chord starts this, so it can't clash with the
    // browser's or the window manager's own; the crosshair says a click
    // is about to be caught.
    if (armed) document.body.style.cursor = "crosshair";
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey);
      document.body.style.cursor = "";
    };
  }, [active, armed]);

  if (!active) return null;
  const candidates = shown === null ? [] : englishFor(shown);
  const count = Object.keys(suggestions(lang)).length;
  return (
    <>
      <Paper
        {...{ [UI_MARK]: true }}
        withBorder shadow="md" p="xs"
        style={{ position: "fixed", left: 12, bottom: 12, zIndex: 4000 }}
      >
        <Group gap="xs">
          <Text size="sm" fw={600}>{t("Help translate")}</Text>
          <Button size="compact-xs" variant={armed ? "filled" : "light"} onClick={() => setArmed(!armed)}>
            {armed ? t("Click the text you want to change (Esc to cancel)") : t("Pick text")}
          </Button>
          <Button size="compact-xs" variant="light" disabled={count === 0} onClick={() => download(lang)}>
            {t("Download my suggestions")} ({count})
          </Button>
          <Button size="compact-xs" variant="default" onClick={() => setEnabled(false)}>
            {t("Turn off")}
          </Button>
        </Group>
      </Paper>
      <Modal
        opened={shown !== null}
        onClose={() => setShown(null)}
        title={t("Help translate")}
        zIndex={5000}
        {...{ [UI_MARK]: true }}
      >
        <Stack gap="sm" {...{ [UI_MARK]: true }}>
          {candidates.length === 0 && shown !== null ? (
            <>
              <Text size="sm" c="dimmed">
                {t("Not in the app's catalog. If this is English text that should be translated, suggest a translation here.")}
              </Text>
              <Candidate key={shown} english={shown} />
            </>
          ) : (
            candidates.map((english) => <Candidate key={english} english={english} />)
          )}
        </Stack>
      </Modal>
    </>
  );
}
