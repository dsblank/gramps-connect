// Copying text to the clipboard, including on pages served over plain http.
// Browsers only provide navigator.clipboard on pages they treat as secure
// (https, or localhost), so on a server reached over http on a home network
// (tiny-host on a NAS or Umbrel, desktop with --host) it's missing. There,
// copying falls back to the older document.execCommand("copy") on a hidden
// text area, which still works in current browsers when it runs from a
// click. Use copyText() (or CopyTextButton) instead of navigator.clipboard
// or Mantine's CopyButton, which only uses navigator.clipboard.
import { t } from "./i18n/i18n";

/** Copies plain text. Throws if the browser refused both ways. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through: e.g. the page isn't focused, or permission was denied.
    }
  }
  if (!copyWithTextArea(text)) throw new Error(t("The clipboard is unavailable in this browser."));
}

/** Copies text as both formatted (HTML) and plain text where the browser
 * supports writing both, so pasting into a word processor keeps the
 * formatting; otherwise copies the plain text. */
export async function copyRichText(text: string, html: string): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
      return;
    } catch {
      // Fall back to plain text.
    }
  }
  await copyText(text);
}

function copyWithTextArea(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  // Off screen but still selectable; fixed so the page doesn't scroll.
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "-9999px";
  area.style.opacity = "0";
  const previousFocus = document.activeElement as HTMLElement | null;
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  previousFocus?.focus?.();
  return ok;
}
