# Gramps Connect

A faster, real-time-collaborative web frontend for
[Gramps](https://gramps-project.org/), the free genealogy software.

<p>
  <a href="https://dsblank.github.io/gramps-connect/tour/"><img alt="Watch the tour" src="https://img.shields.io/badge/%E2%96%B6%20Watch%20the%20tour-1c6fd1?style=for-the-badge"></a>
  <a href="https://github.com/dsblank/gramps-connect/wiki/Installing"><img alt="Download" src="https://img.shields.io/badge/Download-2b8a3e?style=for-the-badge"></a>
  <a href="https://dsblank.github.io/gramps-connect/"><img alt="Home page" src="https://img.shields.io/badge/Home%20page-495057?style=for-the-badge"></a>
  <a href="https://dsblank.github.io/gramps-connect/blog/"><img alt="Blog" src="https://img.shields.io/badge/Blog-495057?style=for-the-badge"></a>
</p>

## Overview

[Gramps](https://gramps-project.org/) is free, open-source genealogy
software for building and researching your family tree.
[gramps-web](https://github.com/gramps-project/gramps-web) is its
established web frontend — it lets you access your tree from a browser,
share it with family members, and collaborate on research together.

Gramps Connect is a newer web frontend for that same
[gramps-web-api](https://github.com/gramps-project/gramps-web-api)
server, built around two ideas:

- **Instant browsing, even on a huge family tree.** Searching or
  filtering a large tree (tens of thousands of people) can otherwise mean
  waiting a long time — one real example took over a minute and a half
  for a single search. Gramps Connect keeps a smart, local copy of the
  parts of your tree you're looking at, right in your browser, so
  browsing, sorting, and filtering feel instant — closer to searching
  contacts already on your phone than looking someone up over a slow
  connection.
- **Watching each other work, live.** Family history is often a group
  effort — several people editing the same tree. Gramps Connect shows you
  what other researchers are changing as they change it, without needing
  to refresh the page, the same way collaborative documents show you a
  co-author's edits appearing in real time.

Gramps Connect reached 1.0 and is still actively developed. The
standalone build, **gramps-connect-desktop**, is the easiest way to try
it (see [Installing](#installing), below); a containerized deployment is
available for hosting it for a family to share (see
[Deploying](#deploying)).

To see it in action, watch the narrated
[ten-minute tour](https://dsblank.github.io/gramps-connect/tour/).

News about releases and new features is posted on the
[blog](https://dsblank.github.io/gramps-connect/blog/), which also has a
[feed](https://dsblank.github.io/gramps-connect/blog/feed.xml) you can
subscribe to.

For a full tour of the app itself, see [docs/Overview.md](docs/Overview.md);
for the search-box query language behind it, see [docs/GOQL.md](docs/GOQL.md).

The **[project wiki](https://github.com/dsblank/gramps-connect/wiki)** has
more, and is kept up to date as features change: an
[Overview](https://github.com/dsblank/gramps-connect/wiki/Overview) feature
tour, [Installing](https://github.com/dsblank/gramps-connect/wiki/Installing)
and [Deploying](https://github.com/dsblank/gramps-connect/wiki/Deploying)
guides, [Data Model and Editing](https://github.com/dsblank/gramps-connect/wiki/Data-Model-and-Editing),
[Messaging](https://github.com/dsblank/gramps-connect/wiki/Messaging),
[GOQL](https://github.com/dsblank/gramps-connect/wiki/GOQL) search syntax,
[Gramplets](https://github.com/dsblank/gramps-connect/wiki/Gramplets),
[Architecture](https://github.com/dsblank/gramps-connect/wiki/Architecture),
and the [Roadmap](https://github.com/dsblank/gramps-connect/wiki/Roadmap).

<img width="1489" height="704" alt="image" src="https://github.com/user-attachments/assets/1183bb72-520f-44fb-ace7-d88c84724697" />

## FAQ

**How does gramps-connect-desktop differ from the server-based
deployment?**

gramps-connect-desktop is the standalone build (see Installing, below).
One file bundles `app/`'s frontend and
`gramps-web-api`'s backend together with SQLite, runs entirely on your
own machine, and only listens on `127.0.0.1` — nothing about it is
reachable over a network, and on first start you create its
administrator account yourself. It's for trying Gramps Connect on your own machine,
not for sharing a tree with anyone else.

`deploy/` (see Deploying, below) is the real multi-user shape: a
containerized `app/` + `gramps-web-api` backed by real Postgres, fronted
by Caddy for TLS, meant to actually be hosted somewhere — real secrets, a
real domain/certificate, and multiple users each with their own login.
It's also the only way to see live collaboration in action — the
standalone build is single-user by design, so there's no one else's
edits to watch appear.

**How does gramps-connect-desktop compare to Gramps Desktop?**

Closer than "server-based deployment" above might suggest — both are
single-user, local-only apps built on the same underlying Gramps
database. Today, Desktop is far ahead on functionality: decades of
native tools, gramplets, and reports that `gramps-web-api`'s REST layer
doesn't (yet) cover, so this isn't a drop-in replacement. But a faster,
browser-based UI over the same data is a real candidate to eventually
rival Desktop for day-to-day use.

**Will my data or anything I do in gramps-connect-desktop get sent
anywhere?**

No. It only listens on `127.0.0.1`, telemetry is disabled, and everything
it stores lives in `~/.gramps-connect-desktop` on your own machine. The one
opt-in exception is outbound e-mail (password reset, etc.) — see
[Configuration](#configuration) — which is off unless you deliberately set
it up.

**Can I import my real family tree into gramps-connect-desktop?**

Yes — Family Trees → Import... takes a Gramps XML (`.gramps`) or GEDCOM
(`.ged`) file, same as the real deployment. Just don't treat it as your
only copy — keep regular backups, as you should with any genealogy
software.

**Does upgrading gramps-connect-desktop wipe my data?**

No — `~/.gramps-connect-desktop` is separate from the app binary, so
installing a newer version reuses whatever's already there. Delete that
folder yourself if you want a clean slate.

## Installing

**Want to try it without building anything?** Every current download lives
on the **[latest release](https://github.com/dsblank/gramps-connect/releases/latest)**
— pick the section below for your platform. All of them are
gramps-connect-desktop, not the real multi-user deployment shape (see
[Deploying](#deploying) below for that): a single downloadable app or
package, no separate install,
server, or database setup beyond what's noted per platform. Every variant
starts with an empty tree — import your own Gramps XML (`.gramps`) or
GEDCOM (`.ged`) file via the app's own Family Trees → Import... screen
once it's running. There's no built-in login: the first time it starts,
it asks you to create your own administrator account.

First run creates a small data directory in your home folder
(`.gramps-connect-desktop`) holding that tree; later runs reuse it. Delete that
folder to reset back to a blank slate. The app only listens on `127.0.0.1`
(your own machine) — it isn't reachable from other devices on your network.
These are unsigned, x86_64-only builds, hence the OS warnings described
below — not a sign anything is wrong.

### Windows

1. Download `gramps-connect-desktop-windows.zip` from the
   [latest release](https://github.com/dsblank/gramps-connect/releases/latest)
   and unzip it (right-click → Extract All).
2. Open the extracted folder and double-click `gramps-connect-desktop.exe`.
3. Windows will likely show a **SmartScreen** warning ("Windows protected
   your PC") because this isn't a signed executable. Click **More info**,
   then **Run anyway**.
4. A window opens automatically, running the app. The first time, create
   your account; after that, sign in with it.

### macOS (Apple Silicon)

For M1/M2/M3/M4 Macs.

1. Download `gramps-connect-desktop-macos-arm64.zip` from the
   [latest release](https://github.com/dsblank/gramps-connect/releases/latest)
   and unzip it (double-click, or right-click → Open, depending on your
   Mac's settings) to get `gramps-connect-desktop.app`.
2. Double-click `gramps-connect-desktop.app`. This build is signed with a
   Developer ID and notarized by Apple, so it should open normally with no
   Gatekeeper warning at all. If you see one anyway, see Troubleshooting.
3. A window opens automatically, running the app. The first time, create
   your account; after that, sign in with it.

### macOS (Intel)

For older Intel-based Macs (pre-Apple Silicon). Same steps as Apple Silicon
above, but download `gramps-connect-desktop-macos-intel.zip` instead.

### Linux (.deb — Debian, Ubuntu, and derivatives)

1. Download the `.deb` file (`gramps-connect-desktop_*_amd64.deb`) from the
   [latest release](https://github.com/dsblank/gramps-connect/releases/latest).
2. Install it: `sudo apt install ./gramps-connect-desktop_*_amd64.deb`
   (installing from a local file rather than a repo, so apt will likely
   warn that the package isn't signed — expected, see Troubleshooting).
3. Run `gramps-connect-desktop` from a terminal, or find "Gramps Connect Desktop"
   in your applications menu.
4. This opens in its own **native window**, using GTK3 + WebKit2 already on
   your system (common on Linux desktops — many apps depend on them
   already; neither is bundled by this package). If your system doesn't
   have them, it opens in a **browser tab** instead (see Troubleshooting).
   The first time, create your account; after that, sign in with it.
5. To uninstall: `sudo apt remove gramps-connect-desktop`.

### Linux (.rpm — Fedora, RHEL, AlmaLinux, and derivatives)

1. Download the `.rpm` file (`gramps-connect-desktop-*.x86_64.rpm`) from the
   [latest release](https://github.com/dsblank/gramps-connect/releases/latest).
2. Install it: `sudo dnf install ./gramps-connect-desktop-*.x86_64.rpm` (on a
   system without `dnf`, `sudo rpm -i gramps-connect-desktop-*.x86_64.rpm`
   works too, just without automatic dependency resolution). As with the
   `.deb` above, installing from a local file means dnf/rpm will likely
   warn that the package isn't signed — expected.
3. Run `gramps-connect-desktop` from a terminal, or find "Gramps Connect Desktop"
   in your applications menu.
4. This opens in its own **native window** (or falls back to a browser tab)
   — same as the `.deb` above. The first time, create your account.
5. To uninstall: `sudo dnf remove gramps-connect-desktop`.

## Configuration

gramps-connect-desktop works with no configuration at all. The one optional
knob is outbound e-mail: by default, anything that would send mail
(password reset, e-mail confirmation, new-user notification — not that
there's anyone to notify on a single-user build) just fails with
"Connection was refused," since there's no mail server on your machine for
it to talk to. To actually send those e-mails, set these environment
variables before launching the app:

| Variable | Purpose |
| --- | --- |
| `GRAMPSWEB_EMAIL_HOST` | SMTP server hostname |
| `GRAMPSWEB_EMAIL_PORT` | SMTP server port (default `465`) |
| `GRAMPSWEB_EMAIL_HOST_USER` | SMTP login username |
| `GRAMPSWEB_EMAIL_HOST_PASSWORD` | SMTP login password |
| `GRAMPSWEB_DEFAULT_FROM_EMAIL` | "From" address on sent e-mails |
| `GRAMPSWEB_EMAIL_USE_SSL` | `true`/`false` — implicit TLS/SSL connection |
| `GRAMPSWEB_EMAIL_USE_STARTTLS` | `true`/`false` — plain connection upgraded via STARTTLS |
| `GRAMPSWEB_EMAIL_USE_TLS` | `true`/`false` — older alias; prefer the two above (default `true`, i.e. implicit TLS) |

Only the variables you set take effect; anything left unset falls back to
gramps-web-api's own default for that option. For example, to send through
Gmail with an [app password](https://support.google.com/accounts/answer/185833):

```bash
GRAMPSWEB_EMAIL_HOST=smtp.gmail.com \
GRAMPSWEB_EMAIL_PORT=587 \
GRAMPSWEB_EMAIL_HOST_USER=you@gmail.com \
GRAMPSWEB_EMAIL_HOST_PASSWORD=your-app-password \
GRAMPSWEB_EMAIL_USE_STARTTLS=true \
GRAMPSWEB_DEFAULT_FROM_EMAIL=you@gmail.com \
./gramps-connect-desktop
```

Run from a terminal, `--browser` skips the native window on macOS/Windows
and always opens in your default browser instead — the same fallback
Linux always uses. Handy if you'd rather use your own browser's
devtools/extensions, or want to rule out the native webview when
something looks wrong:

```bash
./gramps-connect-desktop --browser
```

### Choosing the port, or reaching it from another computer

By default the app listens on `127.0.0.1:5050`, so only the computer it's
running on can open it. `--port` picks a different port, for example
when something else already uses 5050:

```bash
./gramps-connect-desktop --port 8080
```

`--host 0.0.0.0` also accepts connections from other machines on your
network, for example to run it on your main PC and use it from a laptop in
another room. The terminal then prints the address to open on the other
machine, such as `http://192.168.1.20:5050`. Your firewall may need to
allow that port.

The other machine can use that IP address or this computer's own name
(such as `http://mypc.local:5050`). Any other name is refused, so a web
page can't trick a browser into reaching Gramps Connect under a name of
its own. If your router gives this computer another name, add it with
`--allow-host`, for example
`./gramps-connect-desktop --host 0.0.0.0 --allow-host genealogy.home`.

Create your account before you do this: until an account exists, whoever
opens the app first creates it. If you still have the `admin` account of
earlier versions with its password `admin`, change that password first
(user menu → **Profile**). Only do this on a network you
trust. The connection is plain HTTP, and a laptop on public Wi-Fi isn't a
safe place for it. To share a tree properly, see [Deploying](#deploying).

## Troubleshooting

- **Windows SmartScreen ("Windows protected your PC")** — expected, since
  this build isn't code-signed. Click **More info** → **Run anyway**.
- **macOS Gatekeeper ("cannot be opened because Apple cannot check it for
  malicious software")** — this build is signed with a Developer ID and
  notarized by Apple, so this shouldn't happen. If it does, first try
  clearing the quarantine flag from the whole `.app` at once:
  `xattr -cr gramps-connect-desktop.app` (run from Terminal, in the folder
  you unzipped it into). Please also report it — it likely means the
  notarization ticket didn't survive being downloaded/unzipped as expected,
  or the build wasn't notarized correctly.
- **apt/dnf warns the `.deb`/`.rpm` isn't signed, or skips an OpenPGP
  check** — expected. These packages are built by this repo's own CI, not
  published to a signed distro repository, so installing them from a local
  file always looks this way; it doesn't mean anything is wrong.
- **`dnf: command not found` / `rpm: command not found`** — your distro is
  Debian/Ubuntu-based (or otherwise doesn't ship `rpm`), so the `.rpm`
  package is the wrong download. Grab the `.deb` file instead and install it
  with `sudo apt install ./gramps-connect-desktop_*_amd64.deb` (see the `.deb`
  section above).
- **No window or browser tab appears on any platform** — the app always
  tries to open one automatically once its server is up; if that somehow
  fails, open `http://127.0.0.1:5050` yourself (or the port you passed with `--port`). If nothing is listening
  there either, something crashed before reaching that point — check the
  terminal output (Windows: run `gramps-connect-desktop.exe` from a `cmd`/
  PowerShell window instead of double-clicking, so you can see it) for an
  error, and consider opening an issue with that output.
- **The app won't start / port already in use** — only one instance can run
  per port (`5050` unless you passed `--port`). Close any other running
  copy, or anything else using that port, and try again, or start this one
  on another port with `--port`.
- **A browser tab opens instead of a native window** — the app always
  tries a native window first and falls back automatically if it can't:
  WebView2 on Windows (present by default on Windows 10/11) or WKWebView
  on macOS (always present) couldn't be reached, or on Linux, GTK3 +
  WebKit2 aren't installed system-wide (install `python3-gi`,
  `gir1.2-gtk-3.0`, and `gir1.2-webkit2-4.1`, or your distro's
  equivalents, and relaunch to get a native window instead). The app
  still works fully in the browser tab either way — this only affects how
  it's presented, not what it can do. You can also request this
  deliberately with `./gramps-connect-desktop --browser` (see
  [Configuration](#configuration) above).
- **Start over from a blank tree** — delete the `.gramps-connect-desktop`
  folder in your home directory, then relaunch.
- **Looking for a real multi-user deployment instead of this single-user
  local build?** See [Deploying](#deploying) below.

## For Developers

### Architecture

Two mechanisms make `app/` possible:

1. **Local-first cache** — a WASM build of SQLite runs inside the
   browser, mirroring server data (fetched via `gramps-web-api`'s fast,
   SQL-pushed-down `/api/<type>/query/` endpoints) into local tables and
   persisting them to [OPFS](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system)
   so a repeat visit skips the network entirely.
2. **Live sync** — the client polls `gramps-web-api`'s existing
   `GET /api/transactions/history/` endpoint (the object-edit audit/undo
   log it already ships) on a short interval, and for each object it
   reports as changed, refetches and patches just that row in the local
   cache. No persistent connection or Postgres-specific change capture
   required — a plain authenticated `GET`, so it works against any
   backend.

### Repo layout

- **`app/`** — the production React client: all ten object-type views,
  `where_expr` filtering, an OPFS-persisted WASM SQLite cache, and live
  sync, behind a `useSyncExternalStore`-based store layer (`app/src/store/`)
  with `@tanstack/react-virtual` for scrolling.
- **`dev-fixtures/`** — real `gramps-web-api` backends to run `app/`
  against locally (see Getting started below); not part of the product,
  just what makes local development possible without a hand-configured
  server of your own.
  - **`layer2-local-cache/api-fixture/`** and **`api-fixture-example/`** —
    two plain-SQLite instances: the former loaded with
    `gramps-bench`-generated synthetic data (scale testing), the latter
    with Gramps' own official `example.gramps` sample database (real date
    variety — modifiers, quality, ranges/spans). Live sync works against
    either of these too — it's just a poll against
    `/api/transactions/history/`, not tied to Postgres.
  - **`layer3-sync/`** — a real Postgres (`SharedPostgreSQL`)-backed
    instance, useful for exercising genuinely concurrent multi-writer
    edits against the same tree; what `app/.env.example`'s defaults point
    at.
- **`packages/gramps-date/`** — a TypeScript port of Gramps' `Date`
  model, calendar conversion, and locale-aware date display, used by
  `app/` (and anything else that needs to render/build a Gramps `Date`
  struct without a slow per-object round trip through Gramps' own Python
  date displayer). See its own README for scope and provenance.
- **`packages/story/`** — a git submodule of
  [gramps-connect-stories](https://github.com/dsblank/gramps-connect-stories):
  the portable `.story.zip` format for stories (spec, JSON Schema,
  examples) and the `@gramps-connect/story` package that reads, writes
  and validates it. Changes to it are committed in that repo, then picked
  up here by committing the updated submodule pointer.

A root-level npm workspace (`packages/*`, `app`) ties `app/`,
`packages/gramps-date` and `packages/story` together as real workspace
dependencies. The
fast `/query/` endpoints `app/` depends on live in `gramps-web-api`
itself (a separate repo, extended in place, backward compatible) via
[gramps-object-query-language](https://github.com/dsblank/gramps-object-query-language),
not in this repo.

### Getting started

```sh
git clone --recurse-submodules https://github.com/dsblank/gramps-connect.git
# (in an existing clone: git submodule update --init)
npm install                 # installs the workspace (app/ + packages/*)
cp app/.env.example app/.env.local   # points at a running gramps-web-api instance
npm run dev -w app          # starts the Vite dev server
```

`app/` needs a real `gramps-web-api` backend to talk to. The lightest one
is `dev-fixtures/layer2-local-cache/api-fixture-example/setup.sh` — a
plain-SQLite instance on `:5002` loaded with Gramps' own `example.gramps`
(set `VITE_API_BASE=http://localhost:5002` in `app/.env.local`); live sync
works against it, since that is just a poll against
`/api/transactions/history/`. `dev-fixtures/layer3-sync/api-fixture/setup.sh`
is the Postgres-backed one `app/.env.example` points at by default, and the
only fixture for genuinely concurrent multi-writer edits — it additionally
needs a running Postgres and the `SharedPostgreSQL` addon. Every fixture
logs in as `gramps`/`gramps`. Each fixture's secrets (`SECRET_KEY`, the
Postgres password) live in an untracked `.env` next to its `config.cfg`:
copy that fixture's `.env.example` to `.env` and fill it in first. **Read a script before running it** — none of
them are idempotent against an already-populated tree.

Every fixture runs `gramps-web-api` from a source checkout in the *same*
Python environment as the fixture script, so that environment needs:

```sh
pip install -e ~/gramps/gramps --no-deps          # gramps itself
pip install -e ~/gramps/gramps-web-api --no-deps  # + its deps, see below
python3 deploy/webapi-requirements.py ~/gramps/gramps-web-api/pyproject.toml \
  | pip install -r /dev/stdin
```

`gramps-web-api`'s `const.py` does `gi.require_version("Gtk", "3.0")` at
import time, so real PyGObject *and* the GTK3 typelibs have to be present
(`apt install python3-gi gir1.2-gtk-3.0`, or
`conda install -c conda-forge pygobject gtk3`); `PyICU` is optional but
silences a localization warning and fixes name sorting. Note that `app/`
needs `gramps-web-api` v3.22.0 or newer: the `/api/<type>/query/`
endpoints it is built on arrived in v3.21.0 (an older release, fork, or
branch 404s on every one of them), and per-object change history in
v3.22.0.

Gramplets run Python in the browser under Pyodide, against locally-built
wheels that `npm install`'s postinstall step *skips* (with a log line) when
they aren't there yet — leaving gramplets failing at run time with
`No known package with name 'gramps-gen-lib'`. Build them once:

```sh
python3 scripts/build-stub-wheels.py    # gi + orjson stand-ins for Pyodide
python3 scripts/build-gramps-wheel.py   # gramps.gen.lib as a Pyodide wheel
node app/scripts/copy-wasm.mjs          # registers them in public/pyodide/
```

### Sharing a database with Gramps Web

Instead of a `dev-fixtures/` backend, `app/` can talk to the
`gramps-web-api` inside a [Gramps Web](https://www.grampsweb.org/) Docker
container. Both frontends then read and write the same database. The
[Gramps Web quickstart](https://www.grampsweb.org/install_setup/quickstart/)
command keeps nothing across container restarts, so add volumes for its
state, and allow `app/`'s origin through CORS:

```sh
docker run -p 5055:5000 \
  -e GRAMPSWEB_TREE=new \
  -e GRAMPSWEB_CORS_ORIGINS=http://localhost:5173 \
  -v gramps_db:/root/.gramps/grampsdb \
  -v gramps_users:/app/users \
  -v gramps_media:/app/media \
  -v gramps_index:/app/indexdir \
  -v gramps_thumb_cache:/app/thumbnail_cache \
  -v gramps_cache:/app/cache \
  -v gramps_secret:/app/secret \
  ghcr.io/gramps-project/grampsweb:latest
```

Visit `http://localhost:5055` once to create the owner account in Gramps
Web, then set `VITE_API_BASE=http://localhost:5055` in `app/.env.local`,
restart `npm run dev -w app`, and sign in with that same account.
`GRAMPSWEB_CORS_ORIGINS` must match the URL you open `app/` at. The
quickstart's `-e TREE=new` still works but is deprecated in favor of
`GRAMPSWEB_TREE`. Gramps Web's own Deployment docs have a
`docker-compose.yml` with the same volumes plus Celery/Redis for
background jobs; add `GRAMPSWEB_CORS_ORIGINS` to its environment there.

Edits made in Gramps Web show up in `app/` through live sync. Gramps Web
shows `app/`'s edits on reload. This needs gramps-web-api v3.22.0 or newer
(the `/query/` endpoints arrived in v3.21.0 and per-object history in
v3.22.0). The current `grampsweb:latest` image works; Gramps Web shows its
API version under Settings → System Information.

### Deploying

The dev setup above (`npm run dev -w app` plus a `dev-fixtures/` backend)
is for working on the code — it's two separate processes, one of them
unauthenticated-by-default and meant to be thrown away. `deploy/` is the
other thing entirely: a single containerized `app/` + `gramps-web-api`,
backed by real Postgres and fronted by Caddy for TLS, for actually running
Gramps Connect somewhere. Frontend and backend share one container/origin,
so there's no separate frontend image or CORS setup.

**Locally**, to try the real deployment shape rather than the dev server:

```sh
cp deploy/.env.example deploy/.env    # then edit it -- see the file's comments
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Then visit `https://localhost` (Caddy issues itself a local, self-signed
certificate automatically — accept the browser warning).

**On a real host**, build once on GitHub's runners instead of on the host
(`gh workflow run build-docker.yml`, or trigger it from the Actions tab),
which pushes `ghcr.io/<owner>/gramps-connect:latest`, then on the host:

```sh
cp deploy/.env.example deploy/.env    # real secrets/domain this time
docker compose -f deploy/docker-compose.yml --env-file deploy/.env pull
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d
```

Point a domain at the host and edit `deploy/Caddyfile` (one block swap) to
get a real certificate instead of the self-signed one — see
[deploy/README.md](deploy/README.md#tls).

Either way, open the site right after the first start: the first visit
creates the administrator account, whose Home page then offers to create
the first tree. **[deploy/README.md](deploy/README.md)** covers that, plus
importing existing Gramps data, day-to-day `docker compose` commands, and
deployment-specific gotchas.

### Testing

```sh
npm run test -w app         # Vitest: pure store/sync logic, not full-app rendering
npm run typecheck -w app    # tsc --noEmit
npm run test -w packages/gramps-date
npm run test -w packages/story
```

### Translations

`app/`'s UI strings go through `t()` (`app/src/i18n/i18n.ts`), which mirrors
[gramps-web](https://github.com/gramps-project/gramps-web)'s own approach —
a plain `{english: translated}` lookup, no i18n library — merged from two
sources per language, chosen at `setLanguage()` time and cached in-memory
until the next language switch:

- **The Gramps desktop vocabulary** — translated *live*, per request, by
  POSTing the strings actually in use to `gramps-web-api`'s existing
  `GET/POST /api/translations/<lang>` endpoint, which runs them through the
  installed `gramps` package's own gettext catalog. No static copy to keep
  in sync; always as fresh as whatever `gramps` version the server has
  installed. The fixed list of which desktop-vocabulary strings to request
  lives in `i18n.ts`'s `desktopStrings` array — grown by hand, one entry per
  string, whenever a newly-wrapped `t()` call turns out to be real Gramps
  vocabulary rather than something gramps-connect-specific.
- **gramps-web's own UI strings, and Gramps addons' strings** — bootstrapped
  as static `app/public/lang/{locale}.json` files (tracked in git, so the
  app works without anyone needing a Weblate connection) by
  `scripts/bootstrap-translations.py`, which reads `../gramps-web/lang/`
  and `../addons-source/*/po/*-local.po` — sibling checkouts of this repo,
  not a network call. Run it (`python3 scripts/bootstrap-translations.py`,
  needs `pip install polib`) whenever those sibling checkouts get updated
  and you want the static corpus refreshed; it's not wired into any build
  step, so nothing runs it automatically. Safe to re-run: without `--force`
  it skips any locale `.json` that already exists, and even with `--force`
  it only ever overwrites files under `app/public/lang/` — no network
  calls, no git operations, and any bad result is a `git checkout` away
  from undone.

Wrapping more of the app's own strings in `t()` is ongoing, incremental
work — `app/scripts/wrap-translations.mjs` is a one-time codemod (kept
around as a reusable tool) that mechanically wraps plain JSX text and a
safe attribute allowlist (`label`/`title`/`placeholder`); anything sourced
from a variable or object-literal property (view/column configs in
`app/src/store/views.ts`, dynamic API data, `notifications.show()` calls)
needs a manual `t(...)` at whatever component renders it instead.

### Contributing

Discussion happens on the [Gramps Discourse forum](https://gramps.discourse.group/);
issues and pull requests against this repo are welcome.

### Supporting Gramps Connect

Gramps Connect is free and open source. If it's useful to you, you can
support its development through
[GitHub Sponsors](https://github.com/sponsors/dsblank), monthly or once,
or with a gift on [Ko-fi](https://ko-fi.com/dsblank), which needs no account.

## License

AGPL-3.0-or-later, matching `gramps-web-api` and `gramps-web`. See
[LICENSE](LICENSE). `packages/gramps-date` translates GPL-2.0-or-later
Gramps core code into this project's AGPL-3.0-or-later codebase — see
its own README for how those two licenses combine.
