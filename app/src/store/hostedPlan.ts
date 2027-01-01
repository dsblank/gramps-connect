// The plan of a family tree at a hosting service: whether its free trial is
// running out, how its payments stand, and the way to Stripe's pages. The
// service sits beside Gramps Web API on a host (/hosting/v1). No other
// server has one, and none is asked (see serverFeatures.ts).
import { getToken, hasPermissions, refreshTokenNow } from "../auth/auth";
import { API_BASE } from "../config";
import { apiFetch } from "./apiFetch";
import { fetchServerFeatures } from "./serverFeatures";
import { STORAGE_KEYS } from "./storageKeys";
import { setPlanLimits } from "./treeLimits";
import type { HostingPlan, PlanPrice } from "./treeMoves";

export interface HostedPayments {
  /** There is a card, even if its last payment failed. */
  subscribed: boolean;
  price: PlanPrice | null;
  next_payment: string | null;
  plans: (HostingPlan & { fits: boolean })[];
}

export interface HostedPlan {
  /** Whether the person asking owns the tree. Relatives only see `access`. */
  owner: boolean;
  access: "full" | "read_only" | "disabled";
  plan?: HostingPlan | null;
  /** When it runs out, if it does, and why. For a failed payment, the last
   * day to put it right. */
  ends?: string | null;
  ends_reason?: "trial" | "cancelled" | "failed" | null;
  /** When a read-only tree is switched off. */
  switched_off?: string | null;
  contact_email?: string | null;
  /** Null where nothing can be paid: a tree with a code, or no payments. */
  payments?: HostedPayments | null;
}

let current: HostedPlan | null = null;
let loading: Promise<void> | null = null;
let hasPlans: boolean | null = null;
const listeners = new Set<() => void>();

export function subscribeHostedPlan(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Null where there is no plan to speak of, or not known yet. */
export const getHostedPlan = () => current;

/** Roles change when a tree becomes read-only, or is paid for again. What
 * the app offers follows the session's token, so that is renewed. */
async function followRoles(plan: HostedPlan): Promise<void> {
  const canEdit = () => hasPermissions("EditObject");
  const stale = plan.access === "read_only" ? canEdit() : plan.owner && !canEdit();
  if (!stale) return;
  const before = canEdit();
  await refreshTokenNow();
  if (canEdit() === before) return;
  window.location.reload();
  await new Promise(() => {}); // whatever comes next is for the new page
}

export function loadHostedPlan(): Promise<void> {
  if (hasPlans === false) return Promise.resolve();
  loading ??= (async () => {
    hasPlans ??= (await fetchServerFeatures()).hosting;
    if (!hasPlans) return;
    const res = await apiFetch(`${API_BASE}/hosting/v1/account`, {
      headers: { Authorization: `Bearer ${await getToken()}` },
    });
    if (!res.ok) return;
    current = await res.json();
    const plan = current?.plan;
    setPlanLimits(plan ? { ...plan, canChange: Boolean(current!.payments) } : null);
    listeners.forEach((listener) => listener());
    await followRoles(current!);
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** Whether the person is just back from Stripe's pages. Asked once. */
export function backFromPaying(): boolean {
  const back = sessionStorage.getItem(STORAGE_KEYS.paying) !== null;
  sessionStorage.removeItem(STORAGE_KEYS.paying);
  return back;
}

/** Goes to Stripe's page: to pay for a plan or change to it, or without one
 * for the card, the invoices and cancelling. Throws with the service's code
 * as the error's name. */
export async function goToPayments(choice?: { plan: string; period: PlanPrice["period"] }): Promise<void> {
  const res = await apiFetch(`${API_BASE}/hosting/v1/account/payments`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(choice ?? {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.url !== "string") {
    const err = new Error(body.error?.message ?? String(res.status));
    err.name = body.error?.code ?? "server_error";
    throw err;
  }
  sessionStorage.setItem(STORAGE_KEYS.paying, "1");
  window.location.assign(body.url);
}
