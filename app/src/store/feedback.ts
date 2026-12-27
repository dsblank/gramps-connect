// What Help > Send Feedback (FeedbackDialog.tsx) sends, and the links that
// open it already filled in: a private Google form, or a public GitHub
// issue. The app sends nothing itself: the person looks it over on the page
// that opens and sends it from there.
import { FEEDBACK_FORM, GITHUB_REPO_URL } from "../config";
import type { SuggestionFile } from "../i18n/suggestionFile";
import { systemInfoLines, type Metadata } from "./metadataApi";

export type FeedbackKind = "problem" | "idea" | "translation";

/** A form filled in through its link. `kind`, `message`, `language` and
 * `details` are its questions' ids ("entry.123456"), from the form editor's
 * "Pre-fill form". The Kind question's choices must read exactly like
 * KIND_NAMES. */
export interface FeedbackForm {
  url: string;
  kind: string;
  message: string;
  language: string;
  details: string;
}

/** In English whatever the app's language: the developers read these. */
export const KIND_NAMES: Record<FeedbackKind, string> = {
  problem: "Problem",
  idea: "Idea",
  translation: "Translation",
};

export interface Feedback {
  kind: FeedbackKind;
  message: string;
  language: string;
  /** The versions and so on; empty when the person chose to leave them out. */
  details: string[];
  /** Only for "translation". */
  suggestions?: SuggestionFile;
}

/** The versions and settings that help explain a problem. Never the
 * server's address, the tree's name or who is signed in. */
export function feedbackDetails(info: {
  metadata: Metadata | null;
  appVersion: string;
  language: string;
  desktop: boolean;
  screen: string;
  browser: string;
}): string[] {
  // Deprecated settings are for the server's own admin.
  const metadata = { ...info.metadata, deprecations: undefined };
  return [
    ...systemInfoLines(metadata, info.appVersion, info.language),
    `running as: ${info.desktop ? "desktop app" : "hosted server"}`,
    ...(info.screen ? [`screen: ${info.screen}`] : []),
    `browser: ${info.browser}`,
  ];
}

/** One suggestion per line: still JSON that `i18n-extract.mjs --merge`
 * reads, but short enough that a good number fit in a link. */
function suggestionsText(file: SuggestionFile): string {
  const lines = file.suggestions.map((s) => JSON.stringify(s)).join(",\n");
  return `{"language": ${JSON.stringify(file.language)}, "suggestions": [\n${lines}\n]}`;
}

/** The form's Message answer. */
export function formMessage(f: Feedback): string {
  return [f.message.trim(), f.suggestions ? suggestionsText(f.suggestions) : ""].filter(Boolean).join("\n\n");
}

/** The issue's text; also what the dialog shows as "what will be sent". */
export function issueBody(f: Feedback): string {
  return [
    f.message.trim(),
    f.suggestions ? "```json\n" + suggestionsText(f.suggestions) + "\n```" : "",
    f.details.map((line) => `- ${line}`).join("\n"),
  ].filter(Boolean).join("\n\n");
}

function issueTitle(f: Feedback): string {
  if (f.kind === "translation") return `Translation suggestions: ${f.language}`;
  const first = f.message.trim().split("\n")[0];
  return first.length > 80 ? `${first.slice(0, 79).trimEnd()}…` : first;
}

export interface FeedbackLink {
  url: string;
  /** Set when the text is too long for a link: copy this, to be pasted
   * into the page that opens. */
  copy: string | null;
}

// GitHub answers 500 somewhere between 6500 and 7000 characters.
const MAX_LINK = 6000;

export function githubLink(f: Feedback): FeedbackLink {
  const link = (body: string) => `${GITHUB_REPO_URL}/issues/new?${new URLSearchParams({ title: issueTitle(f), body })}`;
  const body = issueBody(f);
  const url = link(body);
  // Someone signed out is sent to the sign-in page with this whole link
  // encoded once more inside that page's own, so that is what has to fit.
  if (encodeURIComponent(url).length <= MAX_LINK) return { url, copy: null };
  return { url: link("(Paste the copied text here.)"), copy: body };
}

export function formLink(f: Feedback, form: FeedbackForm): FeedbackLink {
  const link = (message: string) =>
    `${form.url}?${new URLSearchParams({
      usp: "pp_url",
      [form.kind]: KIND_NAMES[f.kind],
      ...(message ? { [form.message]: message } : {}),
      [form.language]: f.language,
      ...(f.details.length ? { [form.details]: f.details.join("\n") } : {}),
    })}`;
  const message = formMessage(f);
  const url = link(message);
  return url.length <= MAX_LINK ? { url, copy: null } : { url: link(""), copy: message };
}

/** The private form, or null while there isn't one. */
export const feedbackForm: FeedbackForm | null = FEEDBACK_FORM;
