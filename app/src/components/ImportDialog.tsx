import { useState } from "react";
import { Alert, Button, Code, FileButton, Group, List, Loader, Modal, ScrollArea, Stack, Text } from "@mantine/core";
import { getToken, hasPermissions } from "../auth/auth";
import {
  IMPORT_EXTENSIONS,
  formatImportMessages,
  parseImportResult,
  previewImport,
  runImport,
  type ImportCounts,
  type ImportResult,
} from "../store/importApi";
import { fetchMetadata } from "../store/metadataApi";
import { clearAllOpfs } from "../store/opfs";
import { downloadBackup } from "../store/startExport";
import { describeTaskFailure, waitForTask } from "../store/taskApi";
import { rememberIndexTasks } from "../store/searchIndexWatch";
import { getI18nSnapshot, N_, t } from "../i18n/i18n";
import { CopyTextButton } from "./CopyTextButton";

type Stage = "select" | "previewing" | "preview" | "importing" | "done" | "error";

// ObjectCountsSchema's fixed field set (gramps-web-api's schemas.py).
const COUNT_LABELS: Record<string, string> = {
  people: N_("People"),
  families: N_("Families"),
  events: N_("Events"),
  places: N_("Places"),
  repositories: N_("Repositories"),
  sources: N_("Sources"),
  citations: N_("Citations"),
  media: N_("Media"),
  notes: N_("Notes"),
  tags: N_("Tags"),
};

const BUSY_STAGES = new Set<Stage>(["previewing", "importing"]);

interface ImportDialogProps {
  opened: boolean;
  onClose: () => void;
}

function CountList({ counts }: { counts: ImportCounts }) {
  return (
    <List size="sm">
      {Object.entries(counts)
        .filter(([, n]) => n > 0)
        .map(([key, n]) => (
          <List.Item key={key}>
            {t(COUNT_LABELS[key] ?? key)}: {n}
          </List.Item>
        ))}
    </List>
  );
}

/** The importer's diagnostics (e.g. GEDCOM lines it couldn't parse) as a
 * scrollable monospace block -- the GEDCOM report is one message with a
 * line per problem, so it can run long; the server already truncates it at
 * 100k chars with a closing "[Report truncated: ...]" line. */
function ImportReport({ messages, intro }: { messages: string[]; intro: string }) {
  const text = formatImportMessages(messages);
  return (
    <Alert color="yellow" title={t("Import report")}>
      <Stack gap="xs">
        <Text size="sm">{intro}</Text>
        <ScrollArea.Autosize mah={300} type="auto">
          <Code block style={{ whiteSpace: "pre" }}>
            {text}
          </Code>
        </ScrollArea.Autosize>
        <Group justify="flex-end">
          <CopyTextButton value={text}>
            {({ copied, copy }) => (
              <Button size="xs" variant="subtle" onClick={copy}>
                {copied ? t("Copied") : t("Copy report")}
              </Button>
            )}
          </CopyTextButton>
        </Group>
      </Stack>
    </Alert>
  );
}

/** Shown instead of the Import button when the preview found no records: the
 * CSV importer skips lines it can't place without reporting them. */
function NothingFound({ ext }: { ext: string }) {
  return (
    <Alert color="yellow" title={t("Nothing to import")}>
      <Stack gap="xs">
        <Text size="sm">{t("No people, places or other records were found in this file.")}</Text>
        {ext === "csv" && (
          <Text size="sm">
            {t("A CSV file needs the column headings Gramps uses, such as Place, Name and Type. In Gramps desktop, make the file with Family Trees → Export, not with Export View.")}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}

type BackupState = "none" | "running" | "downloaded" | "output" | "failed";

/** An import can't be undone, so the way back is a backup made before it.
 * Says what restoring one costs too: on a shared tree it takes everyone's
 * later changes with it. */
function BackupAdvice({ state, error, onBackup }: { state: BackupState; error: string; onBackup: () => void }) {
  const saved = state === "downloaded" || state === "output";
  return (
    <Alert color={saved ? "green" : "yellow"} variant="light">
      <Stack gap="xs">
        <Text size="sm">
          {t("An import can't be undone, but with a backup you can go back to the tree as it is now. Restoring a backup also removes every change made after it, by anyone.")}
        </Text>
        {!hasPermissions("ViewPrivate") && (
          <Text size="sm" c="orange">
            {t("You do not have permission to view private records, so the backup will be incomplete.")}
          </Text>
        )}
        {state === "failed" && (
          <Text size="sm" c="red">
            {t("The backup didn't work:")} {error}
          </Text>
        )}
        {saved ? (
          <Text size="sm" fw={500}>
            {state === "downloaded" ? t("The backup is in your downloads.") : t("The backup is in Output.")}
          </Text>
        ) : (
          <Group gap="xs">
            <Button size="xs" variant="default" onClick={onBackup} loading={state === "running"}>
              {t("Back Up Tree")}
            </Button>
            {state === "running" && <Text size="sm">{t("Backing up…")}</Text>}
          </Group>
        )}
      </Stack>
    </Alert>
  );
}

function extensionOf(file: File): string {
  return file.name.split(".").pop()?.toLowerCase() ?? "";
}

/** Family Trees -> Import... flow: pick a file, preview its object counts
 * (plus any importer report, e.g. unparseable GEDCOM lines) via a dry run,
 * then confirm to run the real import. A real import that itself reports
 * problems stops on a "done" stage showing them before reloading; one that
 * doesn't reloads straight away. Both preview and the
 * real import dispatch the same Celery task (import_file) gramps-web-api
 * already runs for gramps-web's own import screen, so this just drives that
 * existing endpoint rather than adding anything server-side. */
export function ImportDialog({ opened, onClose }: ImportDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  // What's uploaded: `file`, or the copy csvImport.ts made of it.
  const [upload, setUpload] = useState<File | null>(null);
  const [stage, setStage] = useState<Stage>("select");
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [imported, setImported] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [backup, setBackup] = useState<BackupState>("none");
  const [backupError, setBackupError] = useState("");
  // Nothing to back up in a new tree.
  const [treeEmpty, setTreeEmpty] = useState(false);

  function reset() {
    setFile(null);
    setUpload(null);
    setStage("select");
    setPreview(null);
    setImported(null);
    setError("");
    setBackup("none");
  }

  function handleClose() {
    if (BUSY_STAGES.has(stage) || backup === "running") return;
    if (stage === "done") {
      // the import landed -- every view's cache is already cleared, so
      // closing has to reload just like the Reload button does
      window.location.reload();
      return;
    }
    reset();
    onClose();
  }

  async function handlePreview() {
    if (!file) return;
    const ext = extensionOf(file);
    if (!(IMPORT_EXTENSIONS as readonly string[]).includes(ext)) {
      setError(`Unsupported file type: .${ext || "?"}`);
      setStage("error");
      return;
    }
    setStage("previewing");
    try {
      const token = await getToken();
      // Without it, the backup is offered and a CSV file is read as English.
      const metadata = await fetchMetadata(token).catch(() => null);
      const inTree = metadata?.object_counts;
      setTreeEmpty(!!inTree && !Object.values(inTree).some((n) => n > 0));
      let toSend = file;
      if (ext === "csv") {
        // Loaded only here: it carries Gramps' CSV words in every language.
        const { prepareCsv } = await import("../store/csvImport");
        toSend = await prepareCsv(file, metadata?.locale?.language ?? "en", getI18nSnapshot().lang);
      }
      setUpload(toSend);
      const result = await previewImport(token, ext, toSend);
      if (result.kind === "task") {
        const status = await waitForTask(result.task.id);
        // Otherwise a file the server couldn't read looks like an empty one.
        if (status.state !== "SUCCESS") throw new Error(describeTaskFailure(status));
        setPreview(parseImportResult(status.result_object));
      } else {
        setPreview(result.result);
      }
      setStage("preview");
    } catch (err: any) {
      setError(err.message ?? String(err));
      setStage("error");
    }
  }

  async function handleBackup() {
    setBackup("running");
    try {
      setBackup((await downloadBackup()) ? "downloaded" : "output");
    } catch (err: any) {
      setBackupError(err.message ?? String(err));
      setBackup("failed");
    }
  }

  async function handleConfirm() {
    if (!upload) return;
    const ext = extensionOf(upload);
    setStage("importing");
    try {
      const token = await getToken();
      const result = await runImport(token, ext, upload);
      let outcome: ImportResult;
      if (result.kind === "task") {
        const status = await waitForTask(result.task.id);
        if (status.state !== "SUCCESS") {
          throw new Error(describeTaskFailure(status));
        }
        outcome = parseImportResult(status.result_object);
        rememberIndexTasks(status.result_object);
      } else {
        outcome = result.result;
      }
      // Every view's local cache is now stale (it's missing the newly
      // imported rows) -- see clearAllOpfs()'s doc comment. With nothing
      // to report, reload straight away rather than making the user click
      // through a second dialog; otherwise show the report first.
      await clearAllOpfs();
      if (outcome.messages.length === 0) {
        window.location.reload();
        return;
      }
      setImported(outcome);
      setStage("done");
    } catch (err: any) {
      setError(err.message ?? String(err));
      setStage("error");
    }
  }

  const empty = !!preview && !Object.values(preview.counts).some((n) => n > 0);

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={t("Import Family Tree")}
      size={(stage === "preview" && preview?.messages.length) || stage === "done" ? "lg" : "md"}
      closeOnEscape={!BUSY_STAGES.has(stage) && backup !== "running"}
    >
      <Stack gap="md">
        {stage === "select" && (
          <>
            <FileButton onChange={setFile} accept={IMPORT_EXTENSIONS.map((ext) => `.${ext}`).join(",")}>
              {(props) => (
                <Button {...props} variant="light">
                  {t("Choose file")}
                </Button>
              )}
            </FileButton>
            {file && <Text size="sm">{file.name}</Text>}
            <Group justify="flex-end">
              <Button variant="default" onClick={handleClose}>
                {t("Cancel")}
              </Button>
              <Button disabled={!file} onClick={handlePreview}>
                {t("Preview")}
              </Button>
            </Group>
          </>
        )}

        {stage === "previewing" && (
          <Group justify="center" py="md">
            <Loader size="sm" />
            <Text size="sm">{t("Reading file…")}</Text>
          </Group>
        )}

        {stage === "preview" && preview && (
          <>
            {empty ? (
              <NothingFound ext={file ? extensionOf(file) : ""} />
            ) : (
              <>
                <Text size="sm">{t("This file contains:")}</Text>
                <CountList counts={preview.counts} />
              </>
            )}
            {preview.messages.length > 0 && (
              <ImportReport
                messages={preview.messages}
                intro={t("The importer reported problems reading this file. Importing anyway will skip or approximate the data below.")}
              />
            )}
            {!empty && upload && extensionOf(upload) === "csv" && (
              <Text size="sm">
                {t("If this tree already has a record with the same Gramps ID as one in the file, the file's details are written over it.")}
              </Text>
            )}
            {!empty && (
              <Text size="sm" c="dimmed">
                {t("Importing adds this data to the current family tree and locks it for writes by everyone else until it finishes.")}
              </Text>
            )}
            {!empty && !treeEmpty && <BackupAdvice state={backup} error={backupError} onBackup={handleBackup} />}
            <Group justify="flex-end">
              <Button variant="default" onClick={handleClose} disabled={backup === "running"}>
                {t("Cancel")}
              </Button>
              {/* Waits for the backup, or the import could end up in it. */}
              {!empty && (
                <Button onClick={handleConfirm} disabled={backup === "running"}>
                  {t("Import")}
                </Button>
              )}
            </Group>
          </>
        )}

        {stage === "importing" && (
          <Group justify="center" py="md">
            <Loader size="sm" />
            <Text size="sm">{t("Importing… this may take a while.")}</Text>
          </Group>
        )}

        {stage === "done" && imported && (
          <>
            <Text size="sm">{t("Import finished. Imported:")}</Text>
            <CountList counts={imported.counts} />
            <ImportReport
              messages={imported.messages}
              intro={t("Some of the file could not be imported as-is:")}
            />
            <Group justify="flex-end">
              <Button onClick={() => window.location.reload()}>{t("Reload")}</Button>
            </Group>
          </>
        )}

        {stage === "error" && (
          <>
            <Alert color="red" title={t("Import failed")}>
              {error}
            </Alert>
            <Group justify="flex-end">
              <Button variant="default" onClick={reset}>
                {t("Try again")}
              </Button>
              <Button variant="subtle" onClick={handleClose}>
                {t("Close")}
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}
