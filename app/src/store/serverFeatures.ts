// What a server offers that the app has to know before anyone signs in.
//
// gramps-web-api only tells that to people who are signed in (GET
// /api/metadata/server/), so deploy/docker-entrypoint.sh writes it to a file
// beside the app when the server starts. Some day an endpoint of our own may
// answer instead; fetchServerFeatures() is then the only thing to change.

export interface ServerFeatures {
  /** It is set up to send email. Not that email arrives. */
  email: boolean;
  /** Family trees here are on a hosting service's plans (hostedPlan.ts). */
  hosting: boolean;
}

/** Everything is off where there is no such file: the desktop app, the
 * development server, or a server started in some other way. */
export async function fetchServerFeatures(): Promise<ServerFeatures> {
  let file: any = null;
  try {
    // not the API, hence no apiFetch()
    const res = await fetch("/server-features.json", { cache: "no-cache" });
    if (res.ok) file = await res.json();
  } catch {
    // none, or the app's own page in its place
  }
  return { email: file?.email === true, hosting: file?.hosting === true };
}
