// What the Gramplet Store shows: its two filters, by status (new or needing
// an update, installed, everything) and by what a Gramplet is for (general
// ones, or those for one kind of list). They work together, and with the
// search box: an entry has to pass all three.
import { grampletKind } from "./grampletManifest";
import { findInstalledEntry, hasCatalogUpdate } from "./grampletStore";
import { OBJECT_TYPES } from "./objectEndpoints";
import type { CatalogEntry, Gramplet } from "./types";

/** "todo": not installed in this tree, or installed with an update waiting. */
export type StoreStatus = "todo" | "installed" | "all";

/** "general": run from the Gramplets menu, not tied to a list. Otherwise an
 * object type (objectEndpoints.ts's OBJECT_TYPES), or "all". */
export type StoreScope = string;

/** True for a View Gramplet that can be added under every list. */
export function isForEveryView(views: string[] | undefined): boolean {
  return !views || views.length === 0 || OBJECT_TYPES.every((type) => views.includes(type));
}

export function needsUpdate(entry: CatalogEntry, installed: Gramplet[]): boolean {
  const gramplet = findInstalledEntry(installed, entry.id);
  return !!gramplet && hasCatalogUpdate(gramplet, entry);
}

export function matchesStatus(entry: CatalogEntry, installed: Gramplet[], status: StoreStatus): boolean {
  if (status === "all") return true;
  const isInstalled = !!findInstalledEntry(installed, entry.id);
  return status === "installed" ? isInstalled : !isInstalled || needsUpdate(entry, installed);
}

export function matchesScope(entry: CatalogEntry, scope: StoreScope): boolean {
  if (scope === "all") return true;
  const general = grampletKind(entry) === "window";
  if (scope === "general") return general;
  return !general && (isForEveryView(entry.views) || entry.views!.includes(scope));
}

/** The object types to offer: those some entry is made for. One that only
 * the every-list entries fit would add a choice that says nothing. */
export function scopeTypes(catalog: CatalogEntry[]): string[] {
  return OBJECT_TYPES.filter((type) =>
    catalog.some((entry) => grampletKind(entry) === "view" && !isForEveryView(entry.views) && entry.views!.includes(type)),
  );
}
