// Every localStorage/sessionStorage key gramps-connect uses, in one place.
// All follow one convention: "gramps-connect:<camelCaseName>", with
// ":"-separated parts for keys built at runtime (per Gramplet, per view,
// per tree and user). No other module writes a key literal of its own --
// storageKeys.test.ts enforces that -- so a new key has to be added here
// and tagged, which is what keeps Preferences > General's Export / Import
// / Reset settings (localSettings.ts) from silently missing one.
//
// `setting`: a per-browser preference in localStorage, part of Download /
// Load / Reset. `excluded`: kept out of all three -- sessionStorage
// (sign-in, per-tab state) and the Visited, Activity and recent-picks
// histories.

const P = "gramps-connect:";

type Tag = "setting" | "excluded";

interface KeyDef {
  /** The exact key, or the prefix of a key built at runtime. */
  key: string;
  prefix?: boolean;
  tag: Tag;
}

const DEFS = {
  // localStorage, settings
  colorScheme: { key: `${P}colorScheme`, tag: "setting" },
  language: { key: `${P}language`, tag: "setting" },
  treeManualExpand: { key: `${P}treeManualExpand`, tag: "setting" },
  chartColors: { key: `${P}chartColors`, tag: "setting" },
  browserNotifications: { key: `${P}browserNotifications`, tag: "setting" },
  largeImageChoice: { key: `${P}largeImageChoice`, tag: "setting" },
  asideWidths: { key: `${P}asideWidths`, tag: "setting" },
  asideSplits: { key: `${P}asideSplits`, tag: "setting" },
  boardSidebarWidth: { key: `${P}boardSidebarWidth`, tag: "setting" },
  // "Got a lead?": "More details for the citation" left open, for those who use it.
  leadDetailsOpen: { key: `${P}leadDetailsOpen`, tag: "setting" },
  // "Got a lead?": the Media folder uploads went into last, per tree ({treeId: folder}).
  leadUploadFolder: { key: `${P}leadUploadFolder`, tag: "setting" },
  columnWidths: { key: `${P}columnWidths`, tag: "setting" },
  columnLayouts: { key: `${P}columnLayouts`, tag: "setting" },
  mapViewport: { key: `${P}mapViewport`, tag: "setting" },
  externalSearchWindowGeometry: { key: `${P}externalSearchWindowGeometry`, tag: "setting" },
  relationshipWindowGeometry: { key: `${P}relationshipWindowGeometry`, tag: "setting" },
  viewGrampletPanelHeight: { key: `${P}viewGrampletPanelHeight`, tag: "setting" },
  viewGrampletPanelCollapsed: { key: `${P}viewGrampletPanelCollapsed:`, prefix: true, tag: "setting" },
  viewGrampletWindowGeometry: { key: `${P}viewGrampletWindowGeometry:`, prefix: true, tag: "setting" },
  grampletWindowGeometry: { key: `${P}grampletWindowGeometry:`, prefix: true, tag: "setting" },
  grampletAddedViews: { key: `${P}grampletAddedViews:`, prefix: true, tag: "setting" },
  chartExport: { key: `${P}chartExport`, tag: "setting" },
  // The Export dialog's last settings, per tree (exportSettings.ts).
  exportSettings: { key: `${P}exportSettings`, tag: "setting" },
  externalSearch: { key: `${P}externalSearch`, tag: "setting" },
  anniversariesOnlyLiving: { key: `${P}anniversariesOnlyLiving`, tag: "setting" },
  homePerson: { key: `${P}homePerson`, tag: "setting" },
  homeFamily: { key: `${P}homeFamily`, tag: "setting" },
  rowHint: { key: `${P}rowHint`, tag: "setting" },
  blogDraft: { key: `${P}blogDraft:`, prefix: true, tag: "setting" },
  // Superseded by newsCheck; still read so an old "off" carries over.
  grampletStoreCheck: { key: `${P}grampletStoreCheck`, tag: "setting" },
  newsCheck: { key: `${P}newsCheck`, tag: "setting" },
  // Sections of the pane beside a list, open or closed, per list
  // (related/useSection.ts).
  sectionOpen: { key: `${P}sectionOpen:`, prefix: true, tag: "setting" },
  // Superseded by sectionOpen; still read so an old choice carries over.
  citationsSectionOpen: { key: `${P}citationsSectionOpen`, tag: "setting" },
  eventsSectionOpen: { key: `${P}eventsSectionOpen`, tag: "setting" },
  imageDetailsSectionOpen: { key: `${P}imageDetailsSectionOpen`, tag: "setting" },
  // Media list as a table or as folders, and per tree the open folder and
  // which folders are expanded (mediaListMode.ts).
  mediaListMode: { key: `${P}mediaListMode`, tag: "setting" },
  mediaFolderState: { key: `${P}mediaFolderState`, tag: "setting" },
  // Researcher mode's lists as tables or cards (listLayout.ts).
  listLayout: { key: `${P}listLayout`, tag: "setting" },
  // Places list as a table or as a tree, and per tree the open place and
  // which places are expanded (placeListMode.ts).
  placeListMode: { key: `${P}placeListMode`, tag: "setting" },
  placeTreeState: { key: `${P}placeTreeState`, tag: "setting" },
  // Width of the tree beside the tiles (browse/TileBrowser.tsx), per list:
  // Media folders, Places tree.
  tileBrowserTreeWidths: { key: `${P}tileBrowserTreeWidths`, tag: "setting" },
  // Built-in saved filters hidden in this browser, per tree.
  hiddenBuiltinFilters: { key: `${P}hiddenBuiltinFilters`, tag: "setting" },
  // The icon rail's order and hidden icons (sidebarLayout.ts).
  sidebarLayout: { key: `${P}sidebarLayout`, tag: "setting" },
  // Viewer or Researcher mode, once chosen, and Viewer mode's own icon rail
  // (viewMode.ts).
  viewMode: { key: `${P}viewMode`, tag: "setting" },
  simpleSidebarLayout: { key: `${P}simpleSidebarLayout`, tag: "setting" },
  // localStorage, excluded
  visited: { key: `${P}visited`, tag: "excluded" },
  // A copy of each tree's shared columns (columnSettings.ts), refetched.
  treeColumns: { key: `${P}treeColumns`, tag: "excluded" },
  activity: { key: `${P}activity`, tag: "excluded" },
  // Records chosen in a picker, per tree and user (recentPicks.ts).
  recentPicks: { key: `${P}recentPicks`, tag: "excluded" },
  grampletStoreNews: { key: `${P}grampletStoreNews:`, prefix: true, tag: "excluded" },
  // Unsaved Evidence Board work (loose ends and layout) per case: never part of
  // Download / Load / Reset, so resetting settings can't lose it.
  boardDraft: { key: `${P}boardDraft:`, prefix: true, tag: "excluded" },
  blogNews: { key: `${P}blogNews`, tag: "excluded" },
  // sessionStorage
  token: { key: `${P}token`, tag: "excluded" },
  // Set while someone is on Stripe's pages to pay for a hosted tree.
  paying: { key: `${P}paying`, tag: "excluded" },
  refreshToken: { key: `${P}refreshToken`, tag: "excluded" },
  username: { key: `${P}username`, tag: "excluded" },
  clockSkewMs: { key: `${P}clockSkewMs`, tag: "excluded" },
  pendingIndexTasks: { key: `${P}pendingIndexTasks`, tag: "excluded" },
  navMax: { key: `${P}navMax`, tag: "excluded" },
  pendingGrampsWebLink: { key: `${P}pendingGrampsWebLink`, tag: "excluded" },
  // The person an owner linked to this account ({tree, handle}), from the
  // server -- see homePersonPreference.ts.
  linkedPerson: { key: `${P}linkedPerson`, tag: "excluded" },
} satisfies Record<string, KeyDef>;

type Name = keyof typeof DEFS;
type ExactName = { [K in Name]: (typeof DEFS)[K] extends { prefix: true } ? never : K }[Name];

/** Exact keys by name, e.g. `STORAGE_KEYS.columnWidths`. */
export const STORAGE_KEYS = Object.fromEntries(
  Object.entries(DEFS)
    .filter(([, d]) => !(d as KeyDef).prefix)
    .map(([name, d]) => [name, d.key]),
) as Record<ExactName, string>;

export const viewGrampletPanelCollapsedKey = (viewKey: string) => `${DEFS.viewGrampletPanelCollapsed.key}${viewKey}`;
export const sectionOpenKey = (viewKey: string, section: string) => `${DEFS.sectionOpen.key}${viewKey}:${section}`;
export const viewGrampletWindowGeometryKey = (grampletId: string) =>
  `${DEFS.viewGrampletWindowGeometry.key}${grampletId}`;
export const grampletWindowGeometryKey = (grampletId: string) => `${DEFS.grampletWindowGeometry.key}${grampletId}`;
export const grampletAddedViewsKey = (grampletId: string) => `${DEFS.grampletAddedViews.key}${grampletId}`;
export const grampletStoreNewsKey = (treeId: string, username: string) =>
  `${DEFS.grampletStoreNews.key}${treeId}:${username}`;
export const blogDraftKey = (treeId: string, username: string) => `${DEFS.blogDraft.key}${treeId}:${username}`;
export const boardDraftKey = (treeId: string, username: string, caseKey: string) =>
  `${DEFS.boardDraft.key}${treeId}:${username}:${caseKey}`;

/** True if `key` is a localStorage setting that Download / Load / Reset
 * cover. */
export function isSettingKey(key: string): boolean {
  return Object.values(DEFS).some((d) => {
    const def = d as KeyDef;
    return def.tag === "setting" && (def.prefix ? key.startsWith(def.key) && key.length > def.key.length : key === def.key);
  });
}

/** Every key definition, for the guard test. */
export function allKeyDefs(): readonly KeyDef[] {
  return Object.values(DEFS);
}
