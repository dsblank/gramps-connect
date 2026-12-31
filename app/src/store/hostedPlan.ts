// The plan of a family tree at a hosting service: whether its free trial is
// running out, or has. The service sits beside Gramps Web API on a host
// (/hosting/v1); no other server has one, and answers 404 or the app's page.
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { apiFetch } from "./apiFetch";

export interface HostedPlan {
  /** Whether the person asking owns the tree. Relatives only see `access`. */
  owner: boolean;
  access: "full" | "read_only" | "disabled";
  trial_ends?: string | null;
  /** When a read-only tree is switched off. */
  switched_off?: string | null;
  contact_email?: string | null;
}

let noService = false;

/** Null where there is no plan to speak of. */
export async function fetchHostedPlan(): Promise<HostedPlan | null> {
  if (noService) return null;
  const res = await apiFetch(`${API_BASE}/hosting/v1/account`, {
    headers: { Authorization: `Bearer ${await getToken()}` },
  });
  if (!(res.headers.get("content-type") ?? "").includes("json")) {
    // A service that is only down for a moment answers with a 5xx.
    noService = res.status < 500;
    return null;
  }
  return res.ok ? await res.json() : null;
}
