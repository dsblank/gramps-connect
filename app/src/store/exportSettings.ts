// What was chosen in the Export dialog the last time something was exported,
// so a routine export is ready to go when the dialog opens. Per browser and
// per tree, since people, places and saved filters belong to one tree.
import { getTreeId } from "../auth/auth";
import {
  DEFAULT_LIVING,
  DEFAULT_PEOPLE,
  DEFAULT_YEARS_AFTER_DEATH,
  initialToggleValues,
  LIVING_MODES,
} from "./exportersApi";
import { STORAGE_KEYS } from "./storageKeys";

const STORAGE_KEY = STORAGE_KEYS.exportSettings;

export interface ExportSettings {
  /** The format; null for the default one. */
  extension: string | null;
  people: string;
  startPerson: string | null;
  living: string;
  yearsAfterDeath: number;
  toggles: Record<string, boolean>;
  placeKind: string;
  placeTag: string | null;
  topPlace: { handle: string; label: string } | null;
}

export function defaultExportSettings(): ExportSettings {
  return {
    extension: null,
    people: DEFAULT_PEOPLE,
    startPerson: null,
    living: DEFAULT_LIVING,
    yearsAfterDeath: DEFAULT_YEARS_AFTER_DEATH,
    toggles: initialToggleValues(),
    placeKind: "all",
    placeTag: null,
    topPlace: null,
  };
}

/** Same fallback key as homePersonPreference.ts. */
function treeKey(): string {
  return getTreeId() ?? "unknown";
}

function readAll(): Record<string, ExportSettings> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** The last export's settings, or the defaults. An option added since then
 * has its default. Settings with a living-people choice this version doesn't
 * know are dropped whole, not partly applied. */
export function getExportSettings(): ExportSettings {
  const defaults = defaultExportSettings();
  const saved = readAll()[treeKey()];
  if (!saved || !LIVING_MODES.some((mode) => mode.value === saved.living)) return defaults;
  return { ...defaults, ...saved, toggles: { ...defaults.toggles, ...saved.toggles } };
}

export function rememberExportSettings(settings: ExportSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readAll(), [treeKey()]: settings }));
  } catch {
    // Storage full or blocked: the export itself still goes ahead.
  }
}
