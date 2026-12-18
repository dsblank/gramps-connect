import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Group, Loader, Modal, Progress, SegmentedControl, Stack, Switch, Text } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { clickDownloadLink } from "../../store/downloadFile";
import { getDisplaySettings } from "../../store/displaySettings";
import {
  apiBlogImageLoader,
  buildBlogPdf,
  defaultPaper,
  gatherBlogPdf,
  planBlogPdf,
  type BlogPdfSource,
  type PaperChoice,
} from "../../store/blogPdf";
import { t, tx, N_ } from "../../i18n/i18n";

// Matches gramps-web-api's PERMISSIONS map (auth/const.py) -- the same
// check StoryDownloadDialog.tsx makes.
const PERM_VIEW_PRIVATE = "ViewPrivate";

function plural(n: number, one: string, many: string): string {
  return (n === 1 ? one : many).replace("{n}", String(n));
}

/** "Download PDF" for a blog post (BlogActions.tsx): paper size, the
 * privacy switch with a summary of what it leaves out, then a PDF built
 * in the browser (store/blogPdf.ts) in which the sources the post links
 * to are written out at the end. */
export function BlogDownloadDialog({ opened, onClose, handle }: {
  opened: boolean;
  onClose: () => void;
  handle: string;
}) {
  const canViewPrivate = hasPermissions(PERM_VIEW_PRIVATE);
  const [source, setSource] = useState<BlogPdfSource | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [includePrivate, setIncludePrivate] = useState(false);
  const [paper, setPaper] = useState<PaperChoice>(() => defaultPaper());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    setSource(null);
    setLoadError(null);
    setBuildError(null);
    setNotice(null);
    gatherBlogPdf(handle, controller.signal)
      .then(setSource)
      .catch((err) => {
        if (!controller.signal.aborted) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, [opened, handle, attempt]);

  // A user who can't see private records never received any: there's
  // nothing for the switch to decide, so it isn't shown.
  const plan = useMemo(
    () => source && planBlogPdf(source, { includePrivate: canViewPrivate && includePrivate }),
    [source, canViewPrivate, includePrivate],
  );
  const busy = progress !== null;

  async function handleDownload() {
    if (!source || !plan) return;
    setBuildError(null);
    setNotice(null);
    setProgress({ done: 0, total: 0 });
    try {
      const token = await getToken();
      const built = await buildBlogPdf(source, plan, {
        settings: getDisplaySettings(),
        paper,
        loadImage: apiBlogImageLoader(token),
        onProgress: (done, total) => setProgress({ done, total }),
      });
      const url = URL.createObjectURL(built.pdf);
      clickDownloadLink(url, built.fileName);
      // Long enough for the browser to start the save; the blob isn't
      // needed after that.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (built.failedImages > 0) {
        setNotice(
          built.failedImages === 1
            ? t("Downloaded, but 1 photo couldn't be fetched and was left out.")
            : t("Downloaded, but {n} photos couldn't be fetched and were left out.").replace("{n}", String(built.failedImages)),
        );
      } else {
        onClose();
      }
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(null);
    }
  }

  const leftOut = plan
    ? [
        plan.photosLeftOut > 0 && plural(plan.photosLeftOut, t("1 photo"), t("{n} photos")),
        plan.sourcesLeftOut > 0 && plural(plan.sourcesLeftOut, t("1 source"), t("{n} sources")),
      ].filter(Boolean)
    : [];
  const sourceCount = plan?.sourcesKept ?? 0;

  return (
    // Above the full-screen reading view (BlogPostView.tsx, Mantine's
    // default zIndex 200), which can open this too.
    <Modal opened={opened} onClose={busy ? () => {} : onClose} title={t("Download as PDF")} size="md" zIndex={300}>
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t("Saves this post as a PDF to keep, print or send. Sources the post links to are written out in full at the end, as numbered notes.")}
        </Text>

        {loadError && (
          <Alert color="red">
            <Stack gap="xs">
              <Text size="sm">{loadError}</Text>
              <Group>
                <Button size="xs" variant="light" onClick={() => setAttempt((n) => n + 1)}>{t("Try again")}</Button>
              </Group>
            </Stack>
          </Alert>
        )}

        {!source && !loadError && (
          <Group gap="sm">
            <Loader size="sm" />
            <Text size="sm">{t("Checking the post's sources…")}</Text>
          </Group>
        )}

        {plan && (
          <>
            <Stack gap={4}>
              <Text size="sm" fw={500}>{t("Paper")}</Text>
              <SegmentedControl
                size="xs"
                value={paper}
                disabled={busy}
                onChange={(value) => setPaper(value as PaperChoice)}
                data={[{ value: "A4", label: N_("A4") }, { value: "Letter", label: tx("paper size", "Letter") }]}
                style={{ alignSelf: "flex-start" }}
              />
            </Stack>
            {canViewPrivate && (
              <Switch
                label={t("Include data marked private")}
                description={t("Off leaves out photos and sources marked private.")}
                checked={includePrivate}
                disabled={busy}
                onChange={(event) => setIncludePrivate(event.currentTarget.checked)}
              />
            )}

            {plan.blocked ? (
              <Alert color="yellow">{plan.blocked}</Alert>
            ) : (
              <Stack gap={2}>
                <Text size="sm">
                  {sourceCount === 0
                    ? t("This post doesn't link to any sources.")
                    : sourceCount === 1
                      ? t("1 source will be written out.")
                      : t("{n} sources will be written out.").replace("{n}", String(sourceCount))}
                </Text>
                {leftOut.length > 0 && (
                  <Text size="sm" c="dimmed">{t("Left out: {list}.").replace("{list}", leftOut.join(", "))}</Text>
                )}
              </Stack>
            )}
          </>
        )}

        {progress && (
          <Stack gap={4}>
            <Text size="sm">
              {progress.total > 0 && progress.done < progress.total
                ? t("Preparing photos: {done} of {total}")
                    .replace("{done}", String(progress.done + 1))
                    .replace("{total}", String(progress.total))
                : t("Preparing the file…")}
            </Text>
            <Progress value={progress.total > 0 ? (100 * progress.done) / progress.total : 100} animated />
          </Stack>
        )}

        {buildError && <Alert color="red">{buildError}</Alert>}
        {notice && <Alert color="yellow">{notice}</Alert>}

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={busy}>
            {notice ? t("Close") : t("Cancel")}
          </Button>
          <Button onClick={handleDownload} loading={busy} disabled={!plan || Boolean(plan.blocked)}>
            {t("Download")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
