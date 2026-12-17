// A Gramplet's README (its `readme`, Markdown) as sanitized HTML, for
// GrampletInfoDialog. Not wikiMarkdown.ts's renderer: that one points
// relative links and pictures at the wiki, which a README has nothing to
// do with. Here a web or e-mail link opens in a new tab, an app link
// ("#/person/I0001") opens in place, and anything else (a relative path
// that only made sense next to the file on GitHub) is kept as plain text.
// The README is written by whoever wrote the Gramplet, so the result goes
// through DOMPurify like a Gramplet's own html() output.
import DOMPurify from "dompurify";
import { Marked } from "marked";

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

const EXTERNAL = /^(https?:|mailto:)/i;

export function renderGrampletReadme(markdown: string): string {
  const marked = new Marked({
    renderer: {
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const titleAttr = title ? ` title="${escapeAttr(title)}"` : "";
        if (EXTERNAL.test(href)) {
          return `<a href="${escapeAttr(href)}" target="_blank" rel="noreferrer noopener"${titleAttr}>${text}</a>`;
        }
        if (href.startsWith("#/")) return `<a href="${escapeAttr(href)}"${titleAttr}>${text}</a>`;
        return text;
      },
      image({ href, title, text }) {
        if (!/^https:/i.test(href)) return escapeAttr(text);
        const titleAttr = title ? ` title="${escapeAttr(title)}"` : "";
        return `<img src="${escapeAttr(href)}" alt="${escapeAttr(text)}"${titleAttr} style="max-width:100%" />`;
      },
    },
  });
  const html = marked.parse(markdown, { async: false }) as string;
  return DOMPurify.sanitize(html, { ADD_ATTR: ["target"] });
}
