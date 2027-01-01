// The browser settings someone brought along when moving their tree from the
// desktop app to a host. standalone/move_to_host.py leaves them under
// `movedSettings` in the tree's preferences, for the account it made; the
// app offers them there once (MovedSettingsOffer.tsx) and takes them out.
import { getCurrentUsername, getToken, hasPermissions } from "../auth/auth";
import { fetchTreeConfig, putTreeConfig } from "./displaySettings";
import { parseSettingsFile } from "./localSettings";

const KEY = "movedSettings";

/** The settings waiting for the person signed in, or null. */
export async function fetchMovedSettings(): Promise<Record<string, string> | null> {
  // Taking them out again needs this, so nobody else is asked.
  if (!hasPermissions("EditTree")) return null;
  const waiting = (await fetchTreeConfig(await getToken()))[KEY] as { username?: unknown; file?: unknown } | undefined;
  if (!waiting || waiting.username !== getCurrentUsername()) return null;
  try {
    const { settings } = parseSettingsFile(JSON.stringify(waiting.file));
    return Object.keys(settings).length > 0 ? settings : null;
  } catch {
    return null;
  }
}

export async function removeMovedSettings(): Promise<void> {
  const token = await getToken();
  const { [KEY]: _taken, ...rest } = await fetchTreeConfig(token);
  await putTreeConfig(token, rest);
}
