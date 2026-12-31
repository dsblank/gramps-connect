// Moving a family tree from the desktop app to a hosting service. The
// desktop launcher does the work in the background
// (standalone/tree_moves.py); this asks it to start a step and how it's
// going. Any other server answers 404 (see desktopTrees.ts).
import { parseErrorMessage } from "./api";
import { desktopFetch } from "./desktopTrees";
import type { SettingsFile } from "./localSettings";

/** The hosts to choose from in the Move to a Host dialog. Any other can be
 * entered there by its address. */
export const KNOWN_HOSTS = ["https://gramps-connect.duckdns.org"];

export interface HostingPlan {
  id: string;
  name: string;
  description: string;
  max_people: number;
  max_media_bytes: number;
  price: { amount: string; currency: string; period: string } | null;
}

export interface MoveLook {
  host: string;
  name: string;
  min_password_length: number;
  plans: HostingPlan[];
  /** The smallest listed plan the tree fits in. */
  smallest: string | null;
  version_problem: string | null;
  size: { id: string; name: string; people: number; media: number; media_bytes: number };
}

export interface MediaProblem {
  handle: string;
  gramps_id: string;
  path: string;
  problem: string;
}

export interface MoveStatus {
  /** Where the tree was moved to, until the banner is removed. */
  hosted: { host: string; tree_id: string; done_at: number | null } | null;
  busy: boolean;
  /** Another tree's move is running. */
  other: boolean;
  action: "look" | "code" | "start" | "resume" | null;
  look: MoveLook | null;
  plan: (HostingPlan & { fits: boolean }) | null;
  progress: { stage: "records" | "settings" | "media"; done: number; total: number } | null;
  error: { code: string; message: string } | null;
  saved: {
    host: string;
    username: string;
    tree_id: string;
    stage: string;
    done_at: number | null;
    media_problems: MediaProblem[] | null;
    settings_too_big: boolean | null;
  } | null;
}

export interface MoveAccount {
  host: string;
  code: string;
  full_name: string;
  email: string;
  username: string;
  password: string;
  settings: SettingsFile | null;
}

// Where the tree was moved to, for the banner: known from whichever part of
// the app asked last, so it appears as soon as a move is done.
let hosted: MoveStatus["hosted"] = null;
const listeners = new Set<() => void>();

export function subscribeHosted(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getHosted = () => hosted;

function setHosted(next: MoveStatus["hosted"]) {
  if (next?.host === hosted?.host && next?.tree_id === hosted?.tree_id) return;
  hosted = next;
  for (const listener of listeners) listener();
}

/** null on a server that isn't the desktop app. */
export async function fetchMoveStatus(): Promise<MoveStatus | null> {
  const res = await desktopFetch("/move");
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const status: MoveStatus = await res.json();
  setHosted(status.hosted);
  return status;
}

async function post(action: string, body: object = {}): Promise<void> {
  const res = await desktopFetch(`/move/${action}`, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
}

export const lookAtHost = (host: string) => post("look", { host });
export const checkCode = (host: string, code: string) => post("code", { host, code });
export const startMove = (account: MoveAccount) => post("start", account);
export const resumeMove = (password: string, settings: SettingsFile | null) => post("resume", { password, settings });
export const stopMove = () => post("stop");
export const forgetMove = () => post("forget");
export async function removeHostedBanner(): Promise<void> {
  await post("remove-banner");
  setHosted(null);
}

export function hostedTreeUrl(at: { host: string; tree_id: string }): string {
  return `${at.host}/#/t/${encodeURIComponent(at.tree_id)}/home`;
}
