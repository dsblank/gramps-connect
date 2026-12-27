import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Anchor, Badge, Button, Group, Modal, Paper, Portal, Stack, Switch, Table, Text, Textarea } from "@mantine/core";
import { copyText } from "../clipboard";
import {
  contextKey, contextsFor, englishFor, getI18nSnapshot, officialTranslation, resetAllSuggestions,
  setSuggestion, loadEnglishTemplate, splitKey,
  subscribe as subscribeI18n, suggestionBefore, suggestionPlaces, suggestionStatus, suggestions, t, tx,
  translationSource, type TranslationSource,
} from "../i18n/i18n";
import { placeholdersIn } from "../i18n/findEnglish";
import { suggestionFile } from "../i18n/suggestionFile";
import { currentScreen } from "../store/currentScreen";
import { FeedbackDialog } from "./FeedbackDialog";
import { grampletEnglishFor } from "../pyodidePoc/grampletText";

/** "Help translate": Settings > Language turns it on, which adds a
 * "Translate" switch to the status bar. While that switch is on, clicking
 * any text opens a panel with its English original, its current translation
 * and where that comes from, and a box for a better wording; turn it off
 * to use the app normally again. Suggestions apply straight away and are
 * kept in this browser; "Send my suggestions" (in Settings > Language)
 * sends them to the developers, and "Copy my suggestions" puts them on the clipboard as text shaped like the app's own catalog
 * (app/public/lang/app/{lang}.json) to paste into an issue or post, and
 * saved as a .json file, `node scripts/i18n-extract.mjs --merge FILE`
 * checks them. */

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

// Whether the status bar switch is on. Not saved: a reload starts normally.
let picking = false;

function setPicking(on: boolean) {
  picking = on;
  for (const l of listeners) l();
}

function setEnabled(on: boolean) {
  enabled = on;
  if (!on) picking = false;
  try {
    localStorage.setItem(STORAGE_KEY, on ? "1" : "0");
  } catch {
    // Not saved; fine.
  }
  for (const l of listeners) l();
}

function useStore<T>(get: () => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    get,
  );
}
const useEnabled = () => useStore(() => enabled);
const usePicking = () => useStore(() => picking);

const UI_MARK = "data-help-translate-ui";

/** The words directly in an element, not those of the elements inside it. */
function ownText(el: Element): string {
  return [...el.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** For a click on a switch, checkbox or radio button: its words. Mantine
 * stretches a Switch's invisible <input> over its label and description, so
 * the click lands on that and never on the text; the text under the pointer
 * is what was meant, or else (the slider, the box, a key press) the label. */
function labelTextAt(el: Element, e: MouseEvent): string {
  const input = el instanceof HTMLInputElement ? el : el.closest("label")?.control;
  if (!(input instanceof HTMLInputElement) || !["checkbox", "radio"].includes(input.type)) return "";
  // The Translate switch itself: its mark is on the <input>, not the slider.
  if (input.closest(`[${UI_MARK}]`)) return "";
  const label = input.labels?.[0];
  if (!label) return "";
  // jsdom has no elementsFromPoint.
  const under = document.elementsFromPoint?.(e.clientX, e.clientY).filter((x) => label.contains(x)) ?? [];
  for (const x of [...under, label, ...label.querySelectorAll("*")]) {
    const text = ownText(x);
    if (text) return text;
  }
  return "";
}

/** The text a click landed on: the element's own text, or its placeholder,
 * title or label, looking a few levels up for a wrapper around the text. */
function shownTextAt(e: MouseEvent): string | null {
  let el = e.target instanceof Element ? e.target : null;
  for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
    if (el.closest(`[${UI_MARK}]`)) return null;
    for (const attr of ["placeholder", "title", "aria-label"]) {
      const v = el.getAttribute(attr)?.trim();
      if (v) return v;
    }
    const own = ownText(el) || (el === e.target ? labelTextAt(el, e) : "");
    if (own) return own;
  }
  return null;
}

/** The switch (and the send and copy buttons) for Settings > Language.
 * `onSendingChange` says when its own dialog opens and closes, so the one
 * around it can leave Escape to it. */
export function HelpTranslateSwitch({ onSendingChange }: { onSendingChange?: (open: boolean) => void }) {
  const on = useEnabled();
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const count = Object.keys(suggestions(lang)).length;
  const [sending, setSending] = useState(false);
  const showSending = (open: boolean) => {
    setSending(open);
    onSendingChange?.(open);
  };
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  // What "Reset all my suggestions" just removed, while it can be put back.
  const [removed, setRemoved] = useState<{ lang: string; count: number; undo: () => void } | null>(null);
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
          : t("Adds a Translate switch to the status bar. While it's on, click any text in the app to suggest a better translation. Your suggestions stay in this browser until you send or copy them.")}
      </Text>
      {lang !== "en" && (
        <Group>
          <Button size="xs" disabled={count === 0} onClick={() => showSending(true)}>
            {t("Send my suggestions")}
          </Button>
          <Button size="xs" variant="light" disabled={count === 0} onClick={async () => {
            try {
              await copySuggestions(lang);
              setCopyError("");
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch (err) {
              setCopyError(err instanceof Error ? err.message : String(err));
            }
          }}>
            {copied ? t("Copied") : `${t("Copy my suggestions")} (${count})`}
          </Button>
          {count > 0 && (
            <Button size="xs" variant="default" onClick={() => setRemoved({ lang, count, undo: resetAllSuggestions() })}>
              {t("Reset all my suggestions")}
            </Button>
          )}
          {copyError && <Text size="xs" c="red">{copyError}</Text>}
        </Group>
      )}
      {sending && <FeedbackDialog opened onClose={() => showSending(false)} initialKind="translation" />}
      {removed?.lang === lang && (
        <Group gap="xs">
          <Text size="xs" role="status">
            {removed.count === 1
              ? t("1 suggestion removed.")
              : t("{count} suggestions removed.").replace("{count}", String(removed.count))}
          </Text>
          <Button size="compact-xs" variant="default" onClick={() => { removed.undo(); setRemoved(null); }}>
            {t("Undo")}
          </Button>
        </Group>
      )}
      {lang !== "en" && count > 0 && (
        <Table fz="xs" withRowBorders mt="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("English")}</Table.Th>
              <Table.Th>{t("Translation before")}</Table.Th>
              <Table.Th>{t("Your suggestion")}</Table.Th>
              <Table.Th>{t("Seen on")}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {Object.entries(suggestions(lang)).map(([english, mine]) => (
              <Table.Tr key={english}>
                <Table.Td><KeyLabel id={english} /></Table.Td>
                <Table.Td c="dimmed">
                  {(suggestionBefore(lang)[english] ?? officialTranslation(english)) || t("Not translated yet")}
                  {suggestionStatus(english) === "changed" && (
                    <Text size="xs" c="orange">
                      {t("The official translation is now: {text}").replace("{text}", officialTranslation(english))}
                    </Text>
                  )}
                  {suggestionStatus(english) === "gone" && (
                    <Text size="xs" c="orange">
                      {t("This text may have been reworded: it has no translation any more.")}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{mine}</Table.Td>
                <Table.Td c="dimmed">{suggestionPlaces(lang)[english] ?? ""}</Table.Td>
                <Table.Td>
                  <Button size="compact-xs" variant="default" onClick={() => setSuggestion(english, "")}>
                    {t("Reset")}
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}

/** The status bar's switch; nothing at all unless Help translate is on. */
export function HelpTranslateToggle() {
  const on = useEnabled();
  const isPicking = usePicking();
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  if (!on || lang === "en") return null;
  return (
    <Switch
      {...{ [UI_MARK]: true }}
      size="xs"
      label={t("Translate")}
      checked={isPicking}
      onChange={(e) => setPicking(e.currentTarget.checked)}
    />
  );
}

/** True while one of the app's dialogs is open (not this panel). A dialog's
 * content comes and goes inside Mantine's own portal, which stays under
 * <body> (and so does the dialog's empty root) after it closes, so what is
 * looked for is the content: role="dialog" with aria-modal, which a popover's
 * dropdown (also a "dialog") doesn't have. Watching the whole page is cheap
 * with one check a frame. */
function useDialogOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      setOpen([...dialogs].some((el) => !el.closest(`[${UI_MARK}]`)));
    };
    check();
    const watch = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(check);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return open;
}

/** The status bar sits under a dialog's overlay, so its Translate switch can't
 * be reached while a dialog is open -- and a dialog's own texts are the ones
 * you'd want to translate. While one is open, the same switch floats above it. */
function FloatingTranslateToggle() {
  const on = useEnabled();
  const isPicking = usePicking();
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const dialogOpen = useDialogOpen();
  if (!on || lang === "en" || !dialogOpen) return null;
  return (
    <Portal>
      <Paper
        {...{ [UI_MARK]: true }}
        withBorder
        shadow="md"
        px="sm"
        py={6}
        style={{ position: "fixed", right: 16, bottom: 48, zIndex: 4000 }}
      >
        <Switch
          size="xs"
          label={t("Translate")}
          checked={isPicking}
          onChange={(e) => setPicking(e.currentTarget.checked)}
        />
      </Paper>
    </Portal>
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

/** A catalog key's English text, with its context (when it has one) beneath:
 * the same English can need different wording for a different meaning. */
function KeyLabel({ id }: { id: string }) {
  const { context, english } = splitKey(id);
  return (
    <>
      {english}
      {context && <Text size="xs" c="dimmed">{context}</Text>}
    </>
  );
}

/** What the app shows now for a catalog key. */
function shownFor(id: string): string {
  const { context, english } = splitKey(id);
  return context ? tx(context, english) : t(english);
}

/** `current` is what the text reads as now, for a Gramplet's name or
 * description: the Gramplet Store translates those, not a catalog. */
function Candidate({ english, current, onDone }: { english: string; current?: string; onDone: () => void }) {
  useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const source = translationSource(english);
  const shownNow = current ?? shownFor(english);
  const [text, setText] = useState(splitKey(english).english === shownNow ? "" : shownNow);
  const needed = placeholdersIn(splitKey(english).english);
  const keepsThem = placeholdersIn(text).join() === needed.join();
  return (
    <Paper withBorder p="sm">
      <Stack gap="xs">
        <Group gap="xs" justify="space-between">
          <Text size="sm" fw={600}><KeyLabel id={english} /></Text>
          <Badge variant="light" color={source === "missing" && !current ? "red" : "gray"}>{current && source === "missing" ? t("Gramplet Store") : sourceLabel(source)}</Badge>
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
        {needed.length > 0 && (
          <Text size="xs" c={text.trim() && !keepsThem ? "red" : "dimmed"}>
            {t("Keep these as they are, wherever they belong in the sentence. The app fills them in:")}{" "}
            {[...new Set(needed)].join(" ")}
          </Text>
        )}
        <Group gap="xs">
          <Button size="xs" onClick={() => { setSuggestion(english, text, currentScreen()); onDone(); }} disabled={!text.trim() || !keepsThem}>
            {t("Save")}
          </Button>
          {source === "suggestion" && (
            <Button size="xs" variant="default" onClick={() => { setSuggestion(english, ""); onDone(); }}>
              {t("Reset")}
            </Button>
          )}
        </Group>
      </Stack>
    </Paper>
  );
}

/** Put the suggestions on the clipboard as the same JSON the catalog uses. */
async function copySuggestions(lang: string): Promise<void> {
  // One entry per text, with the language, any context and the screen it was
  // on (a hint for the reviewer); --merge reads it.
  await copyText(JSON.stringify(suggestionFile(lang, suggestions(lang), suggestionPlaces(lang)), null, 2) + "\n");
}

/** Mounted once at the top of the app: catches clicks while the status bar
 * switch is on, and shows the panel. */
export function HelpTranslateHost() {
  const isPicking = usePicking();
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  // The text that was clicked, and the popup opener it belongs to, if any.
  const [shown, setShown] = useState<{ text: string; opener: Element | null } | null>(null);
  // Set while "Open its menu" clicks the opener for real.
  const letThrough = useRef(false);
  const active = isPicking && lang !== "en";

  useEffect(() => {
    if (!active) return;
    void loadEnglishTemplate();
    const onClick = (e: MouseEvent) => {
      if (letThrough.current) return;
      const text = shownTextAt(e);
      if (text === null) return;
      // Keep the click from also pressing the button it landed on.
      e.preventDefault();
      e.stopPropagation();
      // A button that opens a menu or other popup: the click could mean
      // "translate this button" or "open it so I can translate what's
      // inside", so the panel offers both (see below).
      const opener = e.target instanceof Element
        ? e.target.closest('[aria-haspopup]:not([aria-haspopup="false"])')
        : null;
      setShown({ text, opener });
    };
    window.addEventListener("click", onClick, true);
    // The crosshair says a click is about to be caught.
    document.body.style.cursor = "crosshair";
    return () => {
      window.removeEventListener("click", onClick, true);
      document.body.style.cursor = "";
    };
  }, [active]);

  if (!active) return <FloatingTranslateToggle />;
  // The texts that read like this on screen, then the meanings this English has
  // been asked for (tx) that have no wording yet and so still show in English.
  const candidates = shown === null ? [] : [...new Set([
    ...englishFor(shown.text),
    ...contextsFor(shown.text).map((context) => contextKey(context, shown.text)),
  ])];
  // A Gramplet's name or description, translated by the Store.
  const grampletEnglish = shown === null || candidates.length > 0 ? undefined : grampletEnglishFor(shown.text);
  const openIt = () => {
    const opener = shown?.opener;
    setShown(null);
    // After the panel has closed, so it can't take the menu's focus.
    setTimeout(() => {
      if (!opener?.isConnected) return;
      letThrough.current = true;
      try {
        (opener as HTMLElement).click();
      } finally {
        letThrough.current = false;
      }
    }, 250);
  };
  return (
    <>
    <FloatingTranslateToggle />
    <Modal
      opened={shown !== null}
      onClose={() => setShown(null)}
      title={t("Help translate")}
      zIndex={5000}
      {...{ [UI_MARK]: true }}
    >
      <Stack gap="sm" {...{ [UI_MARK]: true }}>
        {shown?.opener && (
          <Group>
            <Button size="xs" variant="light" onClick={openIt}>{t("Open its menu")}</Button>
            <Text size="xs" c="dimmed" maw={300}>
              {t("Opens it as usual, so you can pick the texts inside.")}
            </Text>
          </Group>
        )}
        {shown !== null && grampletEnglish !== undefined ? (
          <Candidate key={grampletEnglish} english={grampletEnglish} current={shown.text} onDone={() => setShown(null)} />
        ) : candidates.length === 0 && shown !== null ? (
          <>
            <Text size="sm" c="dimmed">
              {t("Not in the app's catalog. If this is English text that should be translated, suggest a translation here.")}
            </Text>
            <Candidate key={shown.text} english={shown.text} onDone={() => setShown(null)} />
          </>
        ) : (
          candidates.map((english) => <Candidate key={english} english={english} onDone={() => setShown(null)} />)
        )}
      </Stack>
    </Modal>
    </>
  );
}
