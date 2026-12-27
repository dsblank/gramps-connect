import type { FeedbackForm } from "./store/feedback";

// See .env.example. Unset (e.g. a same-origin deployment like the
// standalone build, where app/'s own server also serves the API) falls
// back to "" -- a relative `${API_BASE}/api/...` then resolves against
// the current page's own origin, which is exactly the desired behavior.
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? "";

/** The Gramps Discourse forum's gramps-connect category, where questions
 * and discussion happen -- linked from Help > Discussion Forum. */
export const DISCUSSION_FORUM_URL = "https://gramps.discourse.group/c/gramps-connect/35";

/** The project's repository; Help > Send Feedback opens a new issue here. */
export const GITHUB_REPO_URL = "https://github.com/dsblank/gramps-connect";

/** The private form behind Help > Send Feedback's "Send privately", which
 * is hidden while this is null. See FeedbackForm for what goes in it. */
export const FEEDBACK_FORM: FeedbackForm | null = null;

/** The project's home page (GitHub Pages), linked from the sign-in page. */
export const PROJECT_HOME_URL = "https://dsblank.github.io/gramps-connect/";

/** The ways to support Gramps Connect (GitHub Sponsors, Ko-fi), linked from
 * Help > About. A wiki page rather than one platform's URL, so the choices
 * can change without a release. */
export const SUPPORT_URL = "https://github.com/dsblank/gramps-connect/wiki/FAQ#how-can-i-support-gramps-connect";

/** The Gramps Connect blog, opened by Help > Gramps Connect Blog & Tours; its Atom feed is what
 * store/blogNews.ts checks daily for new posts. */
export const BLOG_URL = `${PROJECT_HOME_URL}blog/`;
export const BLOG_FEED_URL = `${BLOG_URL}feed.xml`;
