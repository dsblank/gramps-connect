// The main-thread half of pyodideWorker.ts's `need-env` requests: values
// for the home person and bookmark `Env.NAME`s a Gramplet's search uses
// (store/goqlEnv.ts), which a Worker can't read itself. Answered the same
// way by every Gramplet worker owner (the window, the View Gramplet panel
// and the editor), next to answerTokenRequest().
import { GoqlEnvError, goqlEnvValues } from "../store/goqlEnv";
import { LIST_ENV_NAMES } from "../store/goqlEnvNames";
import type { PyodideWorkerResponse } from "./types";

/** Answers `data` if it's a `need-env` message and returns true; returns
 * false (and does nothing) for anything else. */
export function answerEnvRequest(
  worker: Worker,
  data: PyodideWorkerResponse
): data is Extract<PyodideWorkerResponse, { type: "need-env" }> {
  if (data.type !== "need-env") return false;
  const { requestId } = data;
  goqlEnvValues(data.names.filter((name) => LIST_ENV_NAMES.includes(name))).then(
    (env) => worker.postMessage({ type: "env-result", requestId, ok: true, env }),
    (err: unknown) =>
      worker.postMessage({
        type: "env-result",
        requestId,
        ok: false,
        error: err instanceof GoqlEnvError || err instanceof Error ? err.message : String(err),
      })
  );
  return true;
}
