import { Fragment, type ReactNode } from "react";
import { t } from "./i18n";

/** t() for a sentence with elements inside it (a link, bold text): the
 * whole sentence is translated, so each language can put the elements
 * where its word order needs them. `{name}` in the text is replaced with
 * `parts.name`; scripts/i18n-extract.mjs finds the text like any t(). */
export function tNodes(english: string, parts: Record<string, ReactNode>): ReactNode {
  return t(english).split(/(\{[a-zA-Z]+\})/).map((piece, i) => {
    const name = /^\{([a-zA-Z]+)\}$/.exec(piece)?.[1];
    return <Fragment key={i}>{name !== undefined && name in parts ? parts[name] : piece}</Fragment>;
  });
}
