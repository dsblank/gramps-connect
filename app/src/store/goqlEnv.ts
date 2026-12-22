// Values for the `Env.NAME`s an expression uses (goqlEnvNames.ts), sent as
// a query request's `env` (gramps-web-api's QueryBodyArgs.env), which the
// server substitutes before running the expression. So
// `handle in ancestors(handle=Env.HOME_PERSON)` keeps meaning "the home
// person's ancestors" in a saved filter, a custom rule or a list column,
// whoever the home person is when it runs, and `Env.BOOKMARKED_PEOPLE` is
// always the tree's bookmarks as they are now.
import { getToken } from "../auth/auth";
import { getBookmarks, loadBookmarks } from "./bookmarks";
import { resolveHomeFamily } from "./homeFamilyPreference";
import { getHomePersonHandle } from "./homePersonPreference";
import {
  BOOKMARK_ENV_NAMES, HOME_FAMILY_ENV_NAME, HOME_PERSON_ENV_NAME, envNamesInBody, type GoqlEnv,
} from "./goqlEnvNames";

import { t } from "../i18n/i18n";
/** An `Env.NAME` with no value right now, such as Env.HOME_PERSON with no
 * home person. The message is written for whoever wrote the expression. */
export class GoqlEnvError extends Error {}

/** Values for those of `names` that lists and filters supply: the home
 * person, the home family and the bookmarks. Loads the bookmarks first if needed. Any
 * other name is left out, so the server's own error reports it (it lists
 * the names that were sent and suggests a close one). */
export async function goqlEnvValues(names: Iterable<string>, token?: string): Promise<GoqlEnv> {
  const wanted = [...names];
  if (wanted.some((name) => name in BOOKMARK_ENV_NAMES)) {
    await loadBookmarks(token ?? (await getToken()));
  }
  const env: GoqlEnv = {};
  for (const name of wanted) {
    if (name === HOME_PERSON_ENV_NAME) {
      const home = getHomePersonHandle();
      if (!home) {
        throw new GoqlEnvError(t("No home person is set, so Env.HOME_PERSON has no value. Set one on the Home page."));
      }
      env[name] = home;
    } else if (name === HOME_FAMILY_ENV_NAME) {
      const family = await resolveHomeFamily(token);
      if (!family) {
        throw new GoqlEnvError(t("No home family is set, so Env.HOME_FAMILY has no value. Set one on the Home page."));
      }
      env[name] = family;
    } else if (name in BOOKMARK_ENV_NAMES) {
      env[name] = getBookmarks(BOOKMARK_ENV_NAMES[name]);
    }
  }
  return env;
}

/** `body` plus an `env` for the `Env.NAME`s its GOQL uses, or `body`
 * itself when it uses none (so most requests don't change at all). */
export async function withGoqlEnv<T extends Record<string, unknown>>(body: T, token?: string): Promise<T> {
  const names = envNamesInBody(body);
  if (names.size === 0) return body;
  const env = await goqlEnvValues(names, token);
  return Object.keys(env).length > 0 ? { ...body, env } : body;
}
