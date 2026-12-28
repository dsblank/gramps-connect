import { useEffect, useRef, useState } from "react";
import { Anchor, Text } from "@mantine/core";
import { fetchArticleTableNow, tableNote, type ArticleTable } from "../store/articleTables";
import { TABLE_EXAMPLE, TableCodeError } from "../store/tableCode";
import { PythonCode } from "./pythonTokens";
import type { OnNavigate } from "./related/types";
import { t } from "../i18n/i18n";
import classes from "./articleText.module.css";

/** How long the code must be left alone before the preview follows it. */
const TYPING_MS = 600;

/** An article's table written as code (tableCode.ts), as the tree has it
 * now. */
export function ArticleTableView({ code, onNavigate }: { code: string; onNavigate: OnNavigate }) {
  const [table, setTable] = useState<ArticleTable | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const started = useRef(false);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      started.current = true;
      fetchArticleTableNow(code).then(
        (found) => {
          if (cancelled) return;
          setTable(found);
          setError(null);
        },
        (err) => {
          if (!cancelled) setError(err instanceof Error ? err : new Error(String(err)));
        },
      );
    }, started.current ? TYPING_MS : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code]);
  if (error instanceof TableCodeError) {
    return (
      <div>
        <Text size="sm" c="dimmed" mt="xs">{t("This table's code can't be read. Write it like this:")}</Text>
        <PythonCode code={TABLE_EXAMPLE} />
        {error.message && <Text size="sm" c="red" ff="monospace">{error.message}</Text>}
      </div>
    );
  }
  if (error) return <Text size="sm" c="dimmed" my="xs">{t("This table can't be shown now.")} {error.message}</Text>;
  if (!table) return <Text size="sm" c="dimmed" my="xs">{t("Loading…")}</Text>;
  const note = tableNote(table);
  return (
    <div>
      <div className={classes.tableScroll}>
        <table>
          <thead><tr>{table.columns.map((label, i) => <th key={i}>{label}</th>)}</tr></thead>
          <tbody>
            {table.rows.map((row) => (
              <tr key={row.handle}>
                {row.cells.map((cell, i) => (
                  <td key={i}>
                    {table.linked.includes(i)
                      ? <Anchor component="button" type="button" ta="left" style={{ font: "inherit" }} onClick={() => onNavigate(table.view, row.handle)}>{cell.text || "…"}</Anchor>
                      : cell.text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <div className={classes.caption}>{note}</div>}
    </div>
  );
}
