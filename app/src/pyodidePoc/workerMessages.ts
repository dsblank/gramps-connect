// Text the Pyodide worker reports in English, since the worker has no t():
// the page translates it when showing it (GrampletResultView.tsx).
import { N_ } from "../i18n/marker";

/** A run stopped because the sign-in has ended. */
export const SESSION_EXPIRED_TEXT = N_("Your session has expired. Sign in again, then rerun this Gramplet.");
