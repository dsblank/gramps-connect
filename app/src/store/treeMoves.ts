// Moving a family tree from the desktop app to a hosting service. The
// desktop launcher does the work in the background
// (standalone/tree_moves.py); this asks it to start a step and how it's
// going. Any other server answers 404 (see desktopTrees.ts).
import { parseErrorMessage } from "./api";
import { PROJECT_HOME_URL } from "../config";
import { desktopFetch } from "./desktopTrees";
import type { SettingsFile } from "./localSettings";

export interface RegisteredHost {
  name: string;
  url: string;
}

const HOSTS_URL = `${PROJECT_HOME_URL}hosting/hosts.json`;

const HOSTS_WAIT_MS = 5000;

/** The hosts to choose from in the Move to a Host dialog: hosting/hosts.json
 * on the project's website, which can change without a new release. Any other
 * host can be entered there by its address. */
export async function fetchHosts(): Promise<RegisteredHost[]> {
  try {
    const res = await fetch(HOSTS_URL, { cache: "no-cache", signal: AbortSignal.timeout(HOSTS_WAIT_MS) });
    const { hosts } = await res.json();
    if (res.ok) return hosts.filter((h: any) => typeof h?.name === "string" && /^https:\/\/\S+$/.test(h?.url));
  } catch {
    // offline, or the website is down
  }
  return [];
}

export interface PlanPrice {
  amount: string;
  currency: string;
  period: "month" | "year";
}

export interface HostingPlan {
  id: string;
  name: string;
  description: string;
  max_people: number;
  max_media_bytes: number;
  price: PlanPrice | null;
  /** Missing from a host without yearly prices, as `trial` is without trials. */
  prices?: PlanPrice[];
  /** Whether a free trial can be started, or the host approves each first. */
  trial?: "open" | "ask" | null;
}

export interface MoveLook {
  host: string;
  name: string;
  min_password_length: number;
  /** Of the terms at the host's /hosting/terms, or null if it has none. */
  terms_version?: string | null;
  plans: (HostingPlan & { fits: boolean })[];
  /** Free trials without a code. `open` is false while too many are running. */
  trials: { days: number; open: boolean } | null;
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
  action: "look" | "code" | "email" | "confirm" | "request" | "start" | "resume" | null;
  look: MoveLook | null;
  /** The plan of the code that was entered. */
  plan: (HostingPlan & { fits: boolean; trial_days: number | null }) | null;
  /** The address a code was sent to. */
  email: { address: string; confirmed: boolean; trial_used: boolean } | null;
  /** A trial the host was asked for. */
  requested: { plan: string; email: string } | null;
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
    trial_ends: string | null;
  } | null;
}

export interface MoveAccount {
  host: string;
  /** From the host, or empty for a free trial of `plan`. */
  code: string;
  plan: string;
  email_code: string;
  /** The `terms_version` the person agreed to, or empty. */
  agreed_terms: string;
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
export const sendEmailCode = (host: string, email: string) => post("email", { host, email });
export const checkEmailCode = (host: string, email: string, email_code: string) =>
  post("confirm", { host, email, email_code });
export const requestTrial = (request: { host: string; plan: string; email: string; email_code: string; full_name: string }) =>
  post("request", request);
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
