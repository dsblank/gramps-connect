// Creates or edits a "Gramplet"-tagged Media object's own JSON manifest
// (name/description/kind/views/code) -- "New Gramplet…" (MenuBar's Gramplets
// menu), the View Gramplet panel's "Create new View Gramplet", and an existing
// Gramplet's "Edit Gramplet" (MediaGrampletEditButton.tsx, the header
// action slot RelatedPanel.tsx already gives MediaKmlEditButton.tsx for
// the other Media type this app can meaningfully edit) both open this,
// mirroring MapItemEditorDialog.tsx's own new-vs-edit `target` shape.
// Self-contained GET-then-PUT for edit / POST for new, same shape
// RefEditDialog.tsx uses for a small, one-record edit that doesn't need
// the full stacked-draft flow EditButton.tsx's PersonEditDialog/etc. use.
// `id` is never shown/edited here -- purely an internal tab key (see
// types.ts), nothing a Gramplet author needs to think about. `addedViews`
// (which lists currently show this as a tab) isn't edited here either --
// that's PyodidePocPanel.tsx's own per-list (+)/(-) glyphs, not a
// whole-object-edit concern. Name is enforced unique across every other
// Gramplet on the tree (case-insensitive) -- it's both the tab label and
// the heading each option shows under in the "+ Add Gramplet" menu, so a
// duplicate would be hard to tell apart there. `description` is the
// unconstrained half of that pair: free text, not unique, never shown on
// the tab, purely what that same menu puts under the name to say what
// this Gramplet actually does.
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Box, Button, Checkbox, Group, Loader, Modal, MultiSelect, Radio, Select, Stack, Switch, Tabs, Text, TextInput, Textarea } from "@mantine/core";
import { InfoButton } from "../components/InfoButton";
import { canAuthorGramplets, fetchGramplets, fetchGrampletManifest, grampletZipFiles, grampletZipFileText, saveGrampletManifest, uploadGramplet } from "./grampletMedia";
import { getHomePersonHandle } from "../store/homePersonPreference";
import { fetchOwnUser } from "../store/usersApi";
import { getToken } from "../auth/auth";
import { GrampletHelpDialog } from "./GrampletHelpDialog";
import { grampletKind } from "./grampletManifest";
import { readMainViewContext } from "./grampletContext";
import { GrampletTestContextBar, initialTestContext, type GrampletTestContext } from "./GrampletTestContext";
import { GrampletResultView, type RunStatus } from "./GrampletResultView";
import { OBJECT_TYPES, OBJECT_TYPE_LABELS } from "./objectEndpoints";
import { t, tx } from "../i18n/i18n";
import { PythonCodeEditor } from "./PythonCodeEditor";
import type { Gramplet, GrampletKind, GrampletOutputResponse, PyodideWorkerResponse } from "./types";
import { answerTokenRequest } from "./workerToken";
import { answerEnvRequest } from "./workerEnv";
import { grampletGrampsSettings } from "./grampletSettings";
import { newId } from "../newId";

export type GrampletEditorTarget =
  | {
      kind: "new";
      /** Set by PyodidePocPanel.tsx's own "Create new Gramplet" trigger
       * (next to its "+ Add Gramplet" menu) -- defaults the new
       * Gramplet's `views` to just this one type instead of "All", and
       * pre-adds it to this same view's `addedViews`, so saving it
       * (Cancel aside) makes it show up as a tab right there without a
       * separate "+ Add Gramplet" step. MenuBar.tsx's "New Gramplet…"
       * (no particular list in context) omits this. */
      defaultViewKey?: string;
      /** Which Kind the editor starts on -- "window" from the Gramplets
       * menu's "New Gramplet…", "view" (the default) from the panel. The
       * author can still switch it. */
      defaultKind?: GrampletKind;
    }
  | { kind: "edit"; handle: string };

type Status = "loading" | "ready" | "error";

// "Can be used on" is any set of types: one, a few (Family Timeline is
// for People and Families) or all. `views` itself is a plain string array
// (see types.ts) with "all" spelled out as OBJECT_TYPES in full, so
// PyodidePocPanel.tsx's `views.includes(viewKey)` checks need nothing
// else. The MultiSelect shows every type as empty ("All views"), rather
// than ten chips, and emptying it means every type again.

/** The MultiSelect's value for `views`: every type (or none given) is
 * empty, anything narrower is itself. */
function viewsSelectValue(views: string[] | undefined): string[] {
  if (!views || views.length === 0 || OBJECT_TYPES.every((type) => views.includes(type))) return [];
  return OBJECT_TYPES.filter((type) => views.includes(type));
}

// people() (and where -- Gramps Object Query Language, see the (i) button
// above) plus row() -- the last 10 people changed, most recent first.
// row() takes person and when straight (no set_column_titles() call, no field
// picked out by hand): a primary object renders as a clickable link
// (ObjectCellButton.tsx) and a datetime renders as a formatted date
// (pyodideWorker.ts's _pp()/_format_stdlib_datetime()), and since every
// row agrees on each column's kind, the table heads them "Person"/"Date"
// on its own too (_cell_kind()).
const NEW_GRAMPLET_CODE = `import datetime

for person in people(order=["-change"], limit=10):
    row(person, datetime.datetime.fromtimestamp(person.change))
`;

// With no `defaultViewKey` (MenuBar's "New Gramplet…"): usable
// everywhere (`views`) but shown nowhere yet (`addedViews: []`) -- a
// list's own "+ Add Gramplet" is how it actually starts appearing as a
// tab, same deliberate-curation model item 0/3/4 this whole views/
// addedViews split exists for. With one (PyodidePocPanel's "Create new
// Gramplet"): scoped to just that type on both fields instead, so it's
// immediately usable and already showing as a tab back where it was
// created from.
function newGramplet(defaultViewKey?: string, defaultKind: GrampletKind = "view"): Gramplet {
  const views = defaultViewKey ? [defaultViewKey] : OBJECT_TYPES;
  const addedViews = defaultViewKey ? [defaultViewKey] : [];
  return {
    id: newId(),
    ...(defaultKind === "window" ? { kind: "window" as const } : {}),
    label: defaultKind === "window" ? t("New Gramplet") : t("New View Gramplet"),
    description: "",
    code: NEW_GRAMPLET_CODE,
    views,
    addedViews,
  };
}

/** How a zip Gramplet's own code file is named in the file chooser. */
const ZIP_CODE_NAME = "gramplet.py";

export function GrampletEditDialog({
  target,
  onClose,
  onSaved,
}: {
  target: GrampletEditorTarget;
  onClose: () => void;
  /** Fired after any successful save, new or edit -- unlike
   * MapItemEditorDialog.tsx's own onSaved (deliberately edit-only there,
   * since "Add Map Item…" has no particular list watching for a new
   * one), PyodidePocPanel.tsx's "Create new Gramplet" *does* have
   * somewhere to refresh: its own tab list. Passed the just-saved
   * Gramplet (its `id` at least -- `handle` is only set for the edit
   * case, or after a "new" upload if the caller wants to fetch it fresh)
   * so a caller can e.g. select it as the active tab. */
  onSaved?: (gramplet: Gramplet) => void;
}) {
  const [status, setStatus] = useState<Status>(target.kind === "new" ? "ready" : "loading");
  const [error, setError] = useState("");
  const [gramplet, setGramplet] = useState<Gramplet | null>(
    target.kind === "new" ? newGramplet(target.defaultViewKey, target.defaultKind) : null
  );
  const [saving, setSaving] = useState(false);
  // A zip Gramplet's other files (none for any other Gramplet): while it
  // has any, `shownFile` picks which file is shown. Its own code
  // (gramplet.py) stays editable; the others are read-only.
  const zipFiles = useMemo(() => (gramplet ? grampletZipFiles(gramplet) : []), [gramplet?.zip]);
  const [shownFile, setShownFile] = useState(ZIP_CODE_NAME);
  const [runStatus, setRunStatus] = useState<RunStatus>("idle");
  const [runResponse, setRunResponse] = useState<GrampletOutputResponse | null>(null);
  // Every other Gramplet's own name -- the "+ Add Gramplet" menu
  // (PyodidePocPanel.tsx) identifies its options by `label` alone, so two
  // Gramplets sharing a name would be indistinguishable there. Best-effort
  // fetch (a failure here shouldn't block editing the one Gramplet this
  // dialog is actually for) rather than folded into the `status`/`error`
  // state that already covers the manifest fetch itself.
  const [otherNames, setOtherNames] = useState<{ handle?: string; label: string }[]>([]);
  const [helpOpen, setHelpOpen] = useState(false);
  const workerRef = useRef<Worker | null>(null);
  // The runId (see RunGrampletRequest in types.ts) of the most recent
  // handleExecute() call -- pyodideWorker.ts serializes execution but can't
  // cancel a still-running earlier Gramplet outright, so its messages can
  // still arrive after a newer Execute click; worker.onmessage below drops
  // anything whose runId doesn't match this.
  const activeRunIdRef = useRef("");
  // A new Gramplet starts on its settings (to name it); an existing one
  // on its code, the usual reason to open it again.
  const [tab, setTab] = useState<string | null>(target.kind === "new" ? "settings" : "code");
  // The list behind the editor, read once: the editor covers it, so it
  // can't change while this is open.
  const [mainContext] = useState(readMainViewContext);
  // What a run here sees as its list, selection and filter (the Code
  // tab's "Run on list" line). Set once the Gramplet has loaded, since
  // which lists it can be used on comes from it.
  const [testContext, setTestContext] = useState<GrampletTestContext | null>(null);

  useEffect(() => {
    fetchGramplets()
      .then((list) => setOtherNames(list.map((g) => ({ handle: g.handle, label: g.label }))))
      .catch((err) => console.error("[gramplets] failed to check for duplicate names", err));
  }, []);

  // A new Gramplet's author is whoever writes it: their full name, or their
  // user name if they haven't set one.
  useEffect(() => {
    if (target.kind !== "new") return;
    let cancelled = false;
    getToken()
      .then((token) => fetchOwnUser(token))
      .then((user) => {
        const author = user.full_name?.trim() || user.name;
        if (!cancelled && author) setGramplet((g) => (g && !g.author ? { ...g, author } : g));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [target.kind]);

  useEffect(() => {
    if (target.kind !== "edit") return;
    let cancelled = false;
    fetchGrampletManifest(target.handle)
      .then((manifest) => {
        if (cancelled) return;
        setGramplet(manifest);
        setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  useEffect(() => () => workerRef.current?.terminate(), []);

  function getWorker(): Worker {
    if (!workerRef.current) {
      workerRef.current = new Worker(new URL("./pyodideWorker.ts", import.meta.url), {
        type: "module",
      });
    }
    return workerRef.current;
  }

  // Runs whatever's currently in the code editor -- deliberately not
  // gated on Save first, so a Gramplet author can iterate (edit, execute,
  // edit again) without round-tripping through Media each time. `widgetEvent`
  // is set when this run was triggered by clicking an st.*-widget in the
  // preview below (GrampletResultView's onWidgetEvent prop / stBootstrap.ts's
  // st.button()) rather than the Execute button itself.
  async function handleExecute(widgetEvent?: { key: string; value: unknown }) {
    if (!gramplet) return;
    const runId = newId();
    activeRunIdRef.current = runId;
    setRunStatus("loading");
    // Only for a genuine Execute click, not a widget rerun of the exact
    // same code -- GrampletResultView.tsx keeps rendering the *previous*
    // response's blocks through "loading" when one is available, so a
    // widget rerun updates in place (the clicked button/input stays on
    // screen) instead of flickering out to placeholder text and back. A
    // fresh Execute, though, may be running just-edited code that no
    // longer matches what's still on screen, so that one still clears it.
    if (!widgetEvent) setRunResponse(null);
    try {
      const worker = getWorker();
      worker.onmessage = (event: MessageEvent<PyodideWorkerResponse>) => {
        // Before the staleness check: a superseded run waiting on a token
        // would otherwise never finish, holding up the next one.
        if (answerTokenRequest(worker, event.data)) return;
        if (answerEnvRequest(worker, event.data)) return;
        // Stale -- pyodideWorker.ts serializes execution but can't cancel a
        // still-running earlier Gramplet outright (see activeRunIdRef's own
        // doc comment above), so a message for a run superseded by a later
        // Execute click can still arrive; drop it rather than clobbering
        // what's now showing.
        if (event.data.runId !== activeRunIdRef.current) return;
        // "started" and "progress" aren't terminal (see PyodideWorkerResponse
        // in types.ts) -- "started" just confirms execution actually began
        // (nothing to show yet, runStatus already reads "loading" from
        // handleExecute() above), and "progress" is a fresher snapshot of
        // the same status. Status only moves to "done"/"error" on the one
        // message that actually ends the run, and only that one (plus
        // "progress") carries a response worth displaying.
        // run-progress: st.progress()'s value for a window's minimized chip
        // -- the bar itself arrives in the "progress" snapshot below.
        if (event.data.type === "started" || event.data.type === "run-progress") return;
        // The editor only ever does dry runs, so there's never anything to
        // save; answer anyway rather than leave a run waiting.
        if (event.data.type === "commit-changes") {
          worker.postMessage({
            type: "commit-result",
            requestId: event.data.requestId,
            ok: false,
            error: t("The Gramplet editor only does dry runs."),
          });
          return;
        }
        if (event.data.type !== "progress") {
          setRunStatus(event.data.type === "error" ? "error" : "done");
        }
        setRunResponse(event.data);
      };
      worker.postMessage({
        type: "run-gramplet",
        code: gramplet.code,
        zip: gramplet.zip,
        zipChecksum: gramplet.zipChecksum,
        runId,
        grampletId: gramplet.id,
        // The list, selection and filter chosen above the code
        // (GrampletTestContext.tsx), standing in for a real list's.
        selectedType: testContext?.viewKey && testContext.handles.length > 0 ? testContext.viewKey : null,
        selectedHandle: testContext?.viewKey ? testContext.handles[0] ?? null : null,
        selectionHandles: testContext?.viewKey ? testContext.handles : [],
        whereExpr: testContext?.viewKey ? testContext.whereExpr : null,
        filterType: testContext?.viewKey && testContext.whereExpr ? testContext.viewKey : null,
        // The Home person isn't list context at all (a per-browser
        // preference, see homePersonPreference.ts), so get_home_person()
        // works the same here as it does on a real view.
        homePersonHandle: getHomePersonHandle(),
        grampsSettings: grampletGrampsSettings(),
        inLawPattern: t("{0}'s {1}"),
        // Never a real run here, only ever a dry run (see
        // GRAMPLET_WRITES_PLAN.md): to change data, save it and run it from
        // the Gramplets menu.
        allowChanges,
        grampletLabel: gramplet.label,
        ...(widgetEvent ? { widgetEvent } : {}),
      });
    } catch (err) {
      setRunStatus("error");
      setRunResponse({ type: "error", text: err instanceof Error ? err.message : String(err), blocks: [], runId });
    }
  }

  const isWindow = gramplet ? grampletKind(gramplet) === "window" : false;
  // The lists a run here can pretend to be on: a View Gramplet's own
  // Views, or any list for a Gramplet window, which can also run with no
  // list behind it at all.
  const testTypes = useMemo(
    () => (isWindow ? OBJECT_TYPES : OBJECT_TYPES.filter((type) => (gramplet?.views ?? OBJECT_TYPES).includes(type))),
    [isWindow, gramplet?.views]
  );
  useEffect(() => {
    if (gramplet && !testContext) setTestContext(initialTestContext(mainContext, testTypes));
  }, [gramplet, testContext, mainContext, testTypes]);
  // Choosing a different list, selection or filter re-runs it, once it
  // has been run at all, so trying it on someone else is one pick.
  const ranOnce = runStatus !== "idle";
  const testContextKey = testContext ? JSON.stringify([testContext.viewKey, testContext.handles, testContext.whereExpr]) : "";
  const lastRunContextKey = useRef(testContextKey);
  useEffect(() => {
    if (testContextKey === lastRunContextKey.current) return;
    lastRunContextKey.current = testContextKey;
    if (ranOnce) handleExecute();
  }, [testContextKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const allowChanges = isWindow && gramplet?.allowChanges === true;
  const selfHandle = target.kind === "edit" ? target.handle : undefined;
  const trimmedLabel = gramplet?.label.trim() ?? "";
  const isDuplicateName =
    trimmedLabel.length > 0 &&
    otherNames.some((other) => other.handle !== selfHandle && other.label.trim().toLowerCase() === trimmedLabel.toLowerCase());

  async function handleSave() {
    // Second line of defense, not the primary one -- every real entry
    // point that can reach this dialog (PyodidePocPanel.tsx's "Create new
    // Gramplet"/edit-pencil, MediaGrampletEditButton.tsx, MenuBar.tsx's
    // "New Gramplet…") already gates on this same permission before ever
    // opening it. See grampletMedia.ts's GRAMPLET_AUTHOR_PERMISSION doc
    // comment for why authoring needs a higher bar than the underlying
    // Media PUT/POST itself requires.
    if (!gramplet || isDuplicateName || !canAuthorGramplets()) return;
    setSaving(true);
    setError("");
    try {
      // Narrowing `views` (e.g. from "All" down to one type) shouldn't
      // leave this added to a list it's no longer allowed on --
      // PyodidePocPanel.tsx's own tab filter only checks the *effective*
      // addedViews (grampletMedia.ts), not `views`, so that inconsistency
      // would otherwise silently persist rather than showing up anywhere.
      const views = gramplet.views ?? OBJECT_TYPES;
      // A blank/whitespace-only description is dropped from the manifest
      // rather than saved as "" -- the "+ Add Gramplet" menu's own
      // "no description" case (name alone, no second line) is then the
      // single `description === undefined` one, same as a Gramplet saved
      // before this field existed.
      const description = gramplet.description?.trim();
      const readme = gramplet.readme?.trim();
      const toSave: Gramplet = {
        ...gramplet,
        ...(description ? { description } : { description: undefined }),
        readme: readme || undefined,
        views,
        addedViews: (gramplet.addedViews ?? []).filter((v) => views.includes(v)),
        // A View Gramplet has no `kind` written at all (missing means
        // "view", same as every Gramplet saved before it existed).
        kind: isWindow ? "window" : undefined,
        category: isWindow ? gramplet.category?.trim() || undefined : undefined,
        allowChanges: allowChanges || undefined,
      };
      if (target.kind === "new") {
        await uploadGramplet(toSave);
      } else {
        await saveGrampletManifest(target.handle, toSave);
      }
      onSaved?.(toSave);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      opened
      onClose={onClose}
      title={
        target.kind === "new"
          ? isWindow ? t("New Gramplet") : t("New View Gramplet")
          : isWindow ? t("Edit Gramplet") : t("Edit View Gramplet")
      }
      size="90%"
    >
      {status === "loading" && <Loader size="sm" />}
      {status === "error" && !gramplet && <Alert color="red">{error}</Alert>}
      {gramplet && (
        <Stack gap="sm">
          <Tabs value={tab} onChange={setTab}>
            <Tabs.List>
              <Tabs.Tab value="settings" c={isDuplicateName ? "red" : undefined}>
                {t("Settings")}
              </Tabs.Tab>
              <Tabs.Tab value="code">{tx("source code", "Code")}</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="settings" pt="sm">
              <Stack gap="sm">
                <TextInput
                  label={t("Name")}
                  value={gramplet.label}
                  onChange={(e) => setGramplet({ ...gramplet, label: e.currentTarget.value })}
                  error={isDuplicateName ? t("Another Gramplet already has this name") : undefined}
                />
                {gramplet.author && (
                  <Text size="sm" c="dimmed">
                    {t("Written by {0}").replace("{0}", gramplet.author)}
                  </Text>
                )}
                <Radio.Group
                  label={t("Kind")}
                  value={isWindow ? "window" : "view"}
                  // View Gramplets never change data, so switching to one clears
                  // Allow data changes.
                  onChange={(value) =>
                    setGramplet({
                      ...gramplet,
                      kind: value === "window" ? "window" : undefined,
                      ...(value === "window" ? {} : { allowChanges: undefined }),
                    })
                  }
                >
                  <Stack gap={6} mt={6}>
                    <Radio value="window" label={t("Gramplet -- opens in a window from the Gramplets menu")} />
                    <Radio value="view" label={t("View Gramplet -- shows below a list")} />
                  </Stack>
                </Radio.Group>
                <Textarea
                  label={t("Description")}
                  description={
                    isWindow
                      ? t("Shown at the top of its window, to say what this Gramplet does.")
                      : t(
                          "Shown under the name in a list's \"+ Add a View Gramplet\" menu, to say what this View Gramplet does -- the tab itself only ever shows the name."
                        )
                  }
                  value={gramplet.description ?? ""}
                  onChange={(e) => setGramplet({ ...gramplet, description: e.currentTarget.value })}
                  autosize
                  minRows={2}
                />
                <Textarea
                  label={t("Help")}
                  description={t(
                    "How to use it and how to read what it shows, opened by its (?) button. Markdown: **bold**, *italic*, lists, and [links](https://…)."
                  )}
                  value={gramplet.readme ?? ""}
                  onChange={(e) => setGramplet({ ...gramplet, readme: e.currentTarget.value })}
                  autosize
                  minRows={3}
                  maxRows={12}
                />
                {isWindow ? (
                  <>
                    <TextInput
                      label={t("Category")}
                      description={t(
                        "Groups it with others in the Gramplets menu, e.g. \"chart\" or \"data quality\". Leave blank for \"Other\"."
                      )}
                      value={gramplet.category ?? ""}
                      onChange={(e) => setGramplet({ ...gramplet, category: e.currentTarget.value })}
                    />
                    <Checkbox
                      label={t("Allow data changes")}
                      description={t(
                        "Lets its code change and delete records -- person.private = True, set_*() methods, delete(record). Running it here is always a dry run that only shows what would change."
                      )}
                      checked={allowChanges}
                      onChange={(e) => setGramplet({ ...gramplet, allowChanges: e.currentTarget.checked || undefined })}
                    />
                  </>
                ) : (
                  <>
                    <MultiSelect
                      label={t("Views")}
                      description={t("Leave empty for every view.")}
                      placeholder={viewsSelectValue(gramplet.views).length ? undefined : t("All views")}
                      data={OBJECT_TYPES.map((type) => ({ value: type, label: t(OBJECT_TYPE_LABELS[type]) }))}
                      value={viewsSelectValue(gramplet.views)}
                      onChange={(values) => setGramplet({ ...gramplet, views: values.length ? values : OBJECT_TYPES })}
                      clearable
                    />
                    <Switch
                      label={t("Re-run automatically when the selected record changes")}
                      description={t(
                        "Only meaningful with specific Views above (not every view) -- reads the record currently open on that list, as get_selected(). Leave off for a tree-wide summary that doesn't care what's selected. To try it here, pick records under \"Selected\" on the Code tab."
                      )}
                      checked={gramplet.listensToSelection ?? false}
                      onChange={(e) => setGramplet({ ...gramplet, listensToSelection: e.currentTarget.checked })}
                    />
                    <Switch
                      label={t("Re-run automatically when the filter changes")}
                      description={t(
                        "Only meaningful with specific Views above (not every view) -- reads the filter currently applied on that list (the search box or a Filters picker selection), as get_filter(). Leave off for a Gramplet that doesn't care what's filtered in. To try it here, pick one under \"Filter\" on the Code tab."
                      )}
                      checked={gramplet.listensToFilter ?? false}
                      onChange={(e) => setGramplet({ ...gramplet, listensToFilter: e.currentTarget.checked })}
                    />
                  </>
                )}
              </Stack>
            </Tabs.Panel>
            <Tabs.Panel value="code" pt="sm">
              <Stack gap="sm">
                {testContext && (
                  <GrampletTestContextBar
                    value={testContext}
                    onChange={setTestContext}
                    allowedTypes={testTypes}
                    allowNoList={isWindow}
                    main={mainContext}
                  />
                )}
                <Group gap="xs">
                  <Text size="sm" fw={500}>
                    {tx("source code", "Code")}
                  </Text>
                  <InfoButton label={t("How to write a Gramplet")} onClick={() => setHelpOpen(true)} />
                </Group>
                {zipFiles.length > 0 && (
                  <>
                    <Text size="xs" c="dimmed">
                      {t("This Gramplet has other files. Its own code ({0}) can be changed here; the other files are shown read-only. To change them, change its source and upload or install a new version.").replace("{0}", ZIP_CODE_NAME)}
                    </Text>
                    <Select
                      size="xs"
                      label={t("File")}
                      data={[ZIP_CODE_NAME, ...zipFiles.map((f) => ({ value: f.name, label: `${f.name} (${Math.ceil(f.size / 1024)} KB)` }))]}
                      value={shownFile}
                      onChange={(v) => setShownFile(v ?? ZIP_CODE_NAME)}
                      allowDeselect={false}
                    />
                  </>
                )}
                <PythonCodeEditor
                  value={zipFiles.length > 0 && shownFile !== ZIP_CODE_NAME ? grampletZipFileText(gramplet, shownFile) : gramplet.code}
                  onChange={(code) => setGramplet({ ...gramplet, code })}
                  readOnly={zipFiles.length > 0 && shownFile !== ZIP_CODE_NAME}
                  minHeight={320}
                />
                <Group justify="center">
                  <Button size="xs" color="green" onClick={() => handleExecute()} loading={runStatus === "loading"}>
                    {t("Execute")}
                  </Button>
                </Group>
                <Box>
                  <Text size="sm" fw={500} mb={4}>
                    {t("Result")}
                  </Text>
                  <Box
                    p="sm"
                    style={{
                      minHeight: 100,
                      border: "1px solid var(--mantine-color-default-border)",
                      borderRadius: "var(--mantine-radius-sm)",
                    }}
                  >
                    <GrampletResultView
                      status={runStatus}
                      response={runResponse}
                      interactive={false}
                      onWidgetEvent={(key, value) => handleExecute({ key, value })}
                    />
                  </Box>
                </Box>
              </Stack>
            </Tabs.Panel>
          </Tabs>
          {error && <Alert color="red">{error}</Alert>}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={handleSave}
              loading={saving}
              disabled={isDuplicateName || !canAuthorGramplets()}
            >
              {t("Save")}
            </Button>
          </Group>
        </Stack>
      )}
      <GrampletHelpDialog opened={helpOpen} onClose={() => setHelpOpen(false)} />
    </Modal>
  );
}
