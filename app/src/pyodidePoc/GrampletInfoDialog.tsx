// What every Gramplet's (?) button opens, on its tab below a list and in
// its own window's title bar: what it does (`description`), how to use
// it and read what it shows (`readme`, a Store entry's README.md or the
// editor's Help box, in the app's language when there's a README.<lang>.md),
// who wrote it, and its `help` page when it has one.
import { useMemo, useSyncExternalStore } from "react";
import { Anchor, Group, Modal, ScrollArea, Stack, Text, TypographyStylesProvider } from "@mantine/core";
import { getI18nSnapshot, subscribe as subscribeI18n, t } from "../i18n/i18n";
import { renderGrampletReadme } from "./grampletReadme";
import classes from "./GrampletInfoDialog.module.css";
import type { Gramplet } from "./types";
import { grampletDescription, grampletName } from "./grampletText";
import { useStoreHelp } from "./useStoreText";

/** The README to show for `lang`: that locale's, its base language's
 * ("de_AT" -> "de"), else the English `readme`. */
export function readmeFor(gramplet: Pick<Gramplet, "readme" | "readmeTranslations">, lang: string): string | undefined {
  const translations = gramplet.readmeTranslations ?? {};
  return translations[lang] ?? translations[lang.split("_")[0]] ?? gramplet.readme;
}

export function GrampletInfoDialog({ gramplet: installed, opened, onClose }: { gramplet: Gramplet; opened: boolean; onClose: () => void }) {
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const gramplet = useStoreHelp(installed, opened);
  const readme = readmeFor(gramplet, lang)?.trim();
  const description = grampletDescription(gramplet, lang);
  const html = useMemo(() => (opened && readme ? renderGrampletReadme(readme) : ""), [opened, readme]);
  const helpPage = gramplet.help && /^https:\/\//.test(gramplet.help) ? gramplet.help : undefined;
  const credits = [
    gramplet.author && t("By {0}").replace("{0}", gramplet.author),
    gramplet.sourceVersion && t("Version {0}").replace("{0}", gramplet.sourceVersion),
  ].filter(Boolean);

  return (
    <Modal opened={opened} onClose={onClose} title={grampletName(gramplet, lang)} size="lg" scrollAreaComponent={ScrollArea.Autosize}>
      <Stack gap="sm">
        {description && <Text size="sm">{description}</Text>}
        {html ? (
          <TypographyStylesProvider p={0}>
            <div
              className={classes.readme}
              // A link into the app (#/person/...) goes there, so close
              // the dialog that would otherwise cover it.
              onClick={(e) => {
                if ((e.target as Element).closest('a[href^="#/"]')) onClose();
              }}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          </TypographyStylesProvider>
        ) : (
          !description && (
            <Text size="sm" c="dimmed">
              {t("This Gramplet has no instructions.")}
            </Text>
          )
        )}
        {(credits.length > 0 || helpPage) && (
          <Group gap="md" justify="space-between">
            <Text size="xs" c="dimmed">
              {credits.join(" · ")}
            </Text>
            {helpPage && (
              <Anchor href={helpPage} target="_blank" rel="noopener noreferrer" size="sm">
                {t("More help")}
              </Anchor>
            )}
          </Group>
        )}
      </Stack>
    </Modal>
  );
}
