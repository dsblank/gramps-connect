"""Copy a family tree from one Gramps Web API server to a hosting service.

Signs up with the host (its sign-up API is under /hosting/v1/), then sends
the tree's records, surname groups, preferences and media files. The source
tree is only read. The person can stop at any time: running it again carries
on, because what has been done is noted in a small state file, and the host
itself says which media files it still lacks.

Both sides are only used over HTTP, so this works from the desktop app's own
server and also as a command against any other:

    python standalone/move_to_host.py http://localhost:5003 https://host.example

It asks for the passwords (or reads MOVE_SOURCE_PASSWORD, MOVE_HOST_PASSWORD
and MOVE_CODE). Passwords are never written to the state file.

Only the standard library is used, and nothing here imports Gramps.
"""

from __future__ import annotations

import argparse
import getpass
import gzip
import hashlib
import json
import os
import re
import ssl
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
from collections import Counter
from pathlib import PurePosixPath
from typing import Any, Callable
from urllib.parse import quote, urlsplit

API_VERSION = 1
# One zip of media: small enough that an interruption loses little, and that
# the host needs little room and time for each.
BATCH_BYTES = 50 * 1000 * 1000
BATCH_FILES = 500
CHUNK = 256 * 1024
# A token for a restore must come from a sign-in less than 15 minutes ago.
FRESH_SECONDS = 10 * 60
RETRY_WAITS = (1, 3, 10, 30)
# How long to wait for another job on the hosted tree to end, usually one of
# this move's own that was still running when the person stopped it.
BUSY_SECONDS = 60 * 60
BUSY_WAIT = 3
# The server keeps at most 64 KB of preferences per tree.
CONFIG_BYTES = 60 * 1024

# Gramps XML element -> Gramps Web API's name for the records
XML_KINDS = {
    "person": "people",
    "family": "families",
    "event": "events",
    "placeobj": "places",
    "source": "sources",
    "citation": "citations",
    "repository": "repositories",
    "object": "media",
    "note": "notes",
    "tag": "tags",
}


class MoveError(Exception):
    """The move can't go on. `code` is for programs, the text for people."""

    def __init__(self, code: str, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.code, self.status = code, status


class Stopped(Exception):
    """The person stopped the move."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect would send the sign-in on to wherever it points."""

    def redirect_request(self, *args, **kwargs):
        return None


def _certificates(ca_file: str | None) -> ssl.SSLContext:
    """The system's certificates, plus certifi's: a packaged Python doesn't
    always find the system's (macOS, some Linux)."""
    context = ssl.create_default_context(cafile=ca_file)
    if ca_file is None:
        try:
            import certifi

            context.load_verify_locations(certifi.where())
        except (ImportError, OSError):
            pass
    return context


def check_address(url: str) -> str:
    """Return the address without a trailing slash. Passwords and family data
    may only travel encrypted, except within this computer."""
    parts = urlsplit(url if "://" in url else "https://" + url)
    if not parts.hostname or parts.query or parts.fragment or parts.username:
        raise MoveError("bad_address", f"{url} isn't a web address.")
    if parts.scheme != "https" and not (
        parts.scheme == "http" and parts.hostname in ("localhost", "127.0.0.1", "::1")
    ):
        raise MoveError("bad_address", f"{url} doesn't start with https://, so it isn't safe to use.")
    return f"{parts.scheme}://{parts.netloc}{parts.path.rstrip('/')}"


class _Upload:
    """A file being sent: can be stopped partway, and says how far it is."""

    def __init__(self, f, stop: threading.Event) -> None:
        self._file, self._stop = f, stop

    def read(self, size: int = -1) -> bytes:
        if self._stop.is_set():
            raise Stopped
        return self._file.read(size)


class Server:
    """One Gramps Web API server, signed in to one tree."""

    def __init__(self, base: str, label: str, stop: threading.Event, ca_file: str | None = None,
                 own: Callable[[], str] | None = None) -> None:
        """`own` makes sign-in tokens, for the program's own server: it needs
        no password, and may be at any address of this computer."""
        self.base = base.rstrip("/") if own else check_address(base)
        self.label, self.stop, self._own = label, stop, own
        handlers: list[Any] = [_NoRedirect()]
        if self.base.startswith("https"):
            handlers.append(
                urllib.request.HTTPSHandler(context=_certificates(ca_file))
            )
        self._opener = urllib.request.build_opener(*handlers)
        self._access: str | None = None
        self._refresh: str | None = None
        self._credentials: dict[str, str] | None = None
        self._signed_in_at = 0.0
        if own:
            self._access = own()

    # -- requests ---------------------------------------------------------

    def _wait(self, seconds: float) -> None:
        if self.stop.wait(seconds):
            raise Stopped

    def _open(self, method: str, path: str, headers: dict, data=None, timeout: float = 120):
        """Send once. Returns the open response, or raises MoveError."""
        if self.stop.is_set():
            raise Stopped
        request = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            return self._opener.open(request, timeout=timeout)
        except urllib.error.HTTPError as exc:
            with exc:
                text = exc.read(64 * 1024)
                retry_after = exc.headers.get("Retry-After", "")
            code, message = "refused", ""
            try:
                body = json.loads(text)
                detail = body.get("error", body)
                message = str(detail.get("message", ""))
                if isinstance(detail.get("code"), str):
                    code = detail["code"]
            except (ValueError, AttributeError):
                pass
            error = MoveError(
                code,
                f"{self.label} answered: {message or 'HTTP ' + str(exc.code)}",
                exc.code,
            )
            error.retry_after = int(retry_after) if retry_after.isdigit() else None  # type: ignore[attr-defined]
            raise error from None
        except (OSError, ValueError) as exc:  # URLError is an OSError
            reason = getattr(exc, "reason", exc)
            raise MoveError("no_answer", f"Can't reach {self.label} ({self.base}): {reason}") from None

    def send(
        self,
        method: str,
        path: str,
        body: Any = None,
        file: str | None = None,
        kind: str = "application/octet-stream",
        repeat: bool | None = None,
        signed_in: bool = True,
    ):
        """Send a request, again after a rate limit or an expired sign-in, and
        also after a lost connection or server trouble if `repeat` (by default
        for GET), i.e. if sending it twice does no harm."""
        repeat = method == "GET" if repeat is None else repeat
        waits = list(RETRY_WAITS)
        refreshed = False
        while True:
            headers = {}
            if signed_in:
                headers["Authorization"] = f"Bearer {self._access}"
            opened = None
            try:
                if file is not None:
                    opened = open(file, "rb")
                    headers["Content-Type"] = kind
                    headers["Content-Length"] = str(os.path.getsize(file))
                    return self._open(method, path, headers, _Upload(opened, self.stop), timeout=900)
                data = None
                if body is not None:
                    data = json.dumps(body).encode()
                    headers["Content-Type"] = "application/json"
                return self._open(method, path, headers, data)
            except MoveError as exc:
                if exc.status == 401 and signed_in and not refreshed:
                    refreshed = True
                    self._renew()
                    continue
                trouble = exc.status in (502, 503, 504) or exc.code == "no_answer"
                if not waits or not (exc.status == 429 or (repeat and trouble)):
                    raise
                wait = waits.pop(0)
                self._wait(min(max(wait, getattr(exc, "retry_after", None) or 0), 120))
            finally:
                if opened:
                    opened.close()

    def json(self, method: str, path: str, *args, **kwargs) -> Any:
        with self.send(method, path, *args, **kwargs) as response:
            text = response.read()
        try:
            return json.loads(text) if text else None
        except ValueError:
            raise MoveError("bad_answer", f"{self.label} ({self.base}) gave an answer that makes no sense.") from None

    def download(self, path: str, target: str) -> str:
        """Save to `target` and return the MD5, which is Gramps' media checksum."""
        for wait in (*RETRY_WAITS, None):
            digest = hashlib.md5(usedforsecurity=False)
            try:
                with self.send("GET", path) as response, open(target, "wb") as f:
                    expected = response.headers.get("Content-Length")
                    size = 0
                    while chunk := response.read(CHUNK):
                        if self.stop.is_set():
                            raise Stopped
                        f.write(chunk)
                        digest.update(chunk)
                        size += len(chunk)
                if expected is None or size == int(expected):
                    return digest.hexdigest()
            except OSError as exc:
                if not isinstance(exc, (ConnectionError, TimeoutError)):
                    raise  # a full disk, say
            if wait is not None:
                self._wait(wait)
        raise MoveError("no_answer", f"The connection to {self.label} keeps breaking.")

    # -- signing in -------------------------------------------------------

    def sign_in(self, username: str, password: str) -> None:
        self._credentials = {"username": username, "password": password}
        tokens = self.json("POST", "/api/token/", self._credentials, signed_in=False, repeat=True)
        self._access, self._refresh = tokens["access_token"], tokens.get("refresh_token")
        self._signed_in_at = time.monotonic()

    def _renew(self) -> None:
        if self._own:
            self._access = self._own()
            return
        if self._refresh:
            self._access = self._refresh
            try:
                self._access = self.json_once("POST", "/api/token/refresh/")["access_token"]
                return
            except MoveError:
                pass
        if not self._credentials:
            raise MoveError("signed_out", f"The sign-in to {self.label} has ended.")
        self.sign_in(**self._credentials)

    def json_once(self, method: str, path: str) -> Any:
        with self._open(method, path, {"Authorization": f"Bearer {self._access}"}) as response:
            return json.loads(response.read())

    def start_task(self, path: str, file: str, kind: str = "application/octet-stream") -> Any:
        """Upload a file for a job. The server runs one at a time per tree and
        refuses (409) the rest, so wait for whichever is running."""
        until = time.monotonic() + BUSY_SECONDS
        while True:
            try:
                return self.json("POST", path, file=file, kind=kind, repeat=False)
            except MoveError as exc:
                if exc.status != 409 or time.monotonic() > until:
                    raise
            self._wait(BUSY_WAIT)
            self.ensure_fresh()

    def ensure_fresh(self) -> None:
        if self._credentials and time.monotonic() - self._signed_in_at > FRESH_SECONDS:
            self.sign_in(**self._credentials)

    # -- background jobs --------------------------------------------------

    def finish_task(self, answer: Any, on_progress: Callable[[float], None] | None = None) -> Any:
        """Wait for a job if the server runs it in the background."""
        if not isinstance(answer, dict) or not isinstance(answer.get("task"), dict):
            return answer
        wait = 0.5
        while True:
            self._wait(wait)
            wait = min(wait * 1.5, 5)
            task = self.json("GET", f"/api/tasks/{quote(answer['task']['id'])}")
            state, result = task.get("state"), task.get("result_object")
            if state == "SUCCESS":
                return result
            if state in ("FAILURE", "REVOKED"):
                info = task.get("info")
                if isinstance(info, dict):
                    info = info.get("message") or info.get("error") or info
                raise MoveError("job_failed", f"{self.label} couldn't do this: {info or state}")
            if on_progress and isinstance(result, dict) and isinstance(result.get("progress"), (int, float)):
                on_progress(result["progress"])


class State:
    """What has been done, so that a stopped move can carry on."""

    def __init__(self, path: str) -> None:
        self.path = path
        try:
            with open(path, encoding="utf8") as f:
                self.data: dict[str, Any] = json.load(f)
        except FileNotFoundError:
            self.data = {}

    def update(self, **changes: Any) -> None:
        self.data.update(changes)
        os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
        partial = self.path + ".part"
        with open(partial, "w", encoding="utf8") as f:
            json.dump(self.data, f, indent=2)
        os.replace(partial, self.path)


def count_xml_records(path: str) -> dict[str, int]:
    """How many records of each kind a Gramps XML file holds. Only records
    themselves have a `handle`; references to them have an `hlink`."""
    counts: Counter[str] = Counter()
    pattern = re.compile(rb"<(\w+) handle=")
    with open(path, "rb") as raw:
        packed = raw.read(2) == b"\x1f\x8b"
    with (gzip.open(path) if packed else open(path, "rb")) as f:
        for line in f:
            for name in pattern.findall(line):
                kind = XML_KINDS.get(name.decode())
                if kind:
                    counts[kind] += 1
    return {kind: counts[kind] for kind in XML_KINDS.values()}


def release(version: Any) -> tuple[int, int] | None:
    """(6, 0) for Gramps "6.0.8": the data only changes between releases."""
    match = re.match(r"(\d+)\.(\d+)", str(version or ""))
    return (int(match[1]), int(match[2])) if match else None


def safe_member_name(path: str) -> bool:
    """Whether the host can find a file by this path inside a zip."""
    parts = PurePosixPath(path.replace("\\", "/"))
    return bool(parts.parts) and not parts.is_absolute() and ".." not in parts.parts and ":" not in path


Progress = Callable[[str, int, int], None]


class Move:
    """Moves the tree `source` is signed in to. Use: check_plan(), then
    sign_up() or resume(), then send()."""

    def __init__(self, source: Server, host: Server, state: State, on_progress: Progress | None = None) -> None:
        self.source, self.host, self.state = source, host, state
        self.on_progress = on_progress or (lambda stage, done, total: None)
        # The person's own settings from their browser (localSettings.ts's
        # file), and afterwards whether they were too big to send.
        self.browser_settings: dict | None = None
        self.settings_too_big = False

    # -- before anything is created ---------------------------------------

    def host_info(self) -> dict:
        try:
            info = self.host.json("GET", f"/hosting/v{API_VERSION}/info", signed_in=False)
        except MoveError as exc:
            if exc.code == "no_answer":
                raise
            info = None
        if not isinstance(info, dict) or info.get("api_version") != API_VERSION:
            raise MoveError("not_a_host", f"{self.host.base} doesn't offer hosting for Gramps Connect.")
        return info

    def _ask_host(self, path: str, body: dict, repeat: bool = True) -> dict:
        return self.host.json("POST", f"/hosting/v{API_VERSION}/{path}", body, signed_in=False, repeat=repeat)

    def check_code(self, code: str) -> dict:
        """The code's plan, with the days if it is for a free trial."""
        answer = self._ask_host("codes/check", {"code": code})
        return {**answer["plan"], "trial_days": answer.get("trial_days")}

    def send_email_code(self, email: str) -> None:
        """Have the host send a code to this address, to show it's theirs."""
        self._ask_host("emails", {"email": email}, repeat=False)

    def check_email_code(self, email: str, email_code: str) -> dict:
        return self._ask_host("emails/check", {"email": email, "email_code": email_code})

    def ask_for_trial(self, plan: str, size: dict, email: str, email_code: str, full_name: str) -> None:
        """For a plan whose trials the host approves one by one. The answer
        comes by email."""
        self._ask_host("trial-requests", {
            "plan": plan, "email": email, "email_code": email_code, "full_name": full_name,
            "people": size["people"], "media_bytes": size["media_bytes"],
        }, repeat=False)

    def tree_size(self) -> dict:
        """The source tree's name, id, people and media bytes."""
        tree = self.source.json("GET", "/api/trees/-")
        counts = self.source.json("GET", "/api/metadata/")["object_counts"]
        media_bytes = tree.get("usage_media")
        if media_bytes is None:  # the server only notes it after some jobs
            media_bytes = self._measure_media()
        return {
            "id": tree["id"],
            "name": tree["name"],
            "people": counts["people"],
            "media": counts["media"],
            "media_bytes": media_bytes,
        }

    def _measure_media(self) -> int:
        """Add up the media files' sizes, each file once, without fetching them."""
        rows = self.source.json("GET", "/api/media/?keys=handle,checksum")
        total = 0
        for handle in {row["checksum"] or row["handle"]: row["handle"] for row in rows}.values():
            try:
                with self.source.send("HEAD", f"/api/media/{quote(handle)}/file", repeat=True) as response:
                    total += int(response.headers.get("Content-Length") or 0)
            except MoveError as exc:
                if exc.status != 404:  # a missing file takes no room
                    raise
        return total

    @classmethod
    def smallest_plan(cls, plans: list[dict], size: dict) -> dict | None:
        """The smallest plan this tree fits in, or None if it fits in none."""
        fitting = [plan for plan in plans if cls.plan_problem(plan, size) is None]
        return min(fitting, key=lambda plan: (plan["max_people"], plan["max_media_bytes"]), default=None)

    def version_problem(self, info: dict) -> str | None:
        """Why the host's Gramps can't hold this tree, or None if it can.
        Newer is fine: it reads the files of older ones, never the reverse."""
        ours = self.source.json("GET", "/api/metadata/")["gramps"]["version"]
        theirs = info.get("gramps_version")
        if release(ours) and release(theirs) and release(theirs) < release(ours):
            return (
                f"This tree uses Gramps {ours}, but the host still has Gramps {theirs}. "
                "It can move once the host is updated."
            )
        return None

    def _check_data_version(self) -> None:
        """The exact check, possible once signed in: nothing is sent to a host
        whose data version is older than the tree's, or can't be told."""
        versions = [
            server.json("GET", "/api/metadata/").get("database", {}).get("actual_schema")
            for server in (self.source, self.host)
        ]
        if not all(isinstance(version, int) for version in versions):
            raise MoveError("version", "The two servers don't both say which data version they use.")
        if versions[1] < versions[0]:
            raise MoveError(
                "version",
                f"The host's data version ({versions[1]}) is older than this tree's ({versions[0]}). "
                "It can move once the host is updated.",
            )

    @staticmethod
    def plan_problem(plan: dict, size: dict) -> str | None:
        """Why this tree doesn't fit in the plan, or None if it does."""
        if size["people"] > plan["max_people"]:
            return f"This tree has {size['people']:,} people. The plan allows {plan['max_people']:,}."
        if size["media_bytes"] > plan["max_media_bytes"]:
            return (
                f"This tree's media files take {size['media_bytes'] / 1e6:,.0f} MB. "
                f"The plan allows {plan['max_media_bytes'] / 1e6:,.0f} MB."
            )
        return None

    # -- the account ------------------------------------------------------

    def sign_up(self, code: str, size: dict, username: str, password: str, email: str, full_name: str,
                plan: str = "", email_code: str = "", agreed_terms: str = "") -> None:
        """With a code from the host, or for a free trial of `plan`."""
        body = {
            **({"code": code} if code else {"plan": plan}),
            **({"email_code": email_code} if email_code else {}),
            **({"agreed_terms": agreed_terms} if agreed_terms else {}),
            "tree_name": size["name"],
            "full_name": full_name,
            "email": email,
            "username": username,
            "password": password,
        }
        try:
            made = self.host.json("POST", f"/hosting/v{API_VERSION}/signups", body, signed_in=False)
        except MoveError as exc:
            if exc.code not in ("username_taken", "code_used_up", "trial_used", "wrong_email_code"):
                raise
            # Perhaps by this very move, if its answer got lost.
            try:
                self.host.sign_in(username, password)
            except MoveError:
                raise exc from None
            tree = self.host.json("GET", "/api/trees/-")
            if tree["name"] != size["name"] or any(self._host_counts().values()):
                raise exc from None
            made = {"tree_id": tree["id"]}
        else:
            self.host.sign_in(username, password)
        self.state.update(
            host=self.host.base,
            username=username,
            source_tree=size["id"],
            tree_id=made["tree_id"],
            stage="signed_up",
        )

    def resume(self, size: dict, password: str) -> None:
        data = self.state.data
        if data["host"] != self.host.base or data["source_tree"] != size["id"]:
            raise MoveError("other_move", f"{self.state.path} belongs to another move.")
        try:
            self.host.sign_in(data["username"], password)
        except MoveError as exc:
            if exc.status == 403:
                raise MoveError("wrong_password", "This password isn't right.") from None
            raise
        if self.host.json("GET", "/api/trees/-")["id"] != data["tree_id"]:
            raise MoveError("other_tree", "This account now belongs to another family tree at the host.")

    # -- sending ----------------------------------------------------------

    def send(self) -> dict:
        """Send everything not sent yet. Returns what to tell the person."""
        if self.state.data["stage"] in ("signed_up", "sending_records"):
            self._check_data_version()
            self._send_records()
        if self.state.data["stage"] == "records_sent":
            self._send_settings()
            self.state.update(stage="settings_sent")
        problems = self._send_media()
        self.state.update(stage="done")
        trial_ends = self._tell_copied()
        return {
            "url": self.host.base,
            "tree_id": self.state.data["tree_id"],
            "counts": self.state.data["counts"],
            "media_problems": problems,
            "trial_ends": trial_ends,
        }

    def _tell_copied(self) -> str | None:
        """A free trial's days start now. Returns when it ends, if it's one.
        No harm if this fails: the host starts them by itself after a while."""
        try:
            self.host.ensure_fresh()
            answer = self.host.json("POST", f"/hosting/v{API_VERSION}/account/copied", repeat=True)
        except MoveError:
            return None
        ends = answer.get("trial_ends") if isinstance(answer, dict) else None
        return ends if isinstance(ends, str) else None

    def _host_counts(self) -> dict[str, int]:
        counts = self.host.json("GET", "/api/metadata/")["object_counts"]
        return {kind: counts.get(kind, 0) for kind in XML_KINDS.values()}

    def _wait_for_records(self, answer: Any, counts: dict[str, int]) -> None:
        """Wait for the import to end, and check that everything arrived."""
        self.host.finish_task(
            answer, lambda part: self.on_progress("records", int(max(part, 0) * 100), 100)
        )
        arrived = self._host_counts()
        if arrived != counts:
            wrong = [f"{kind} {arrived[kind]:,} of {n:,}" for kind, n in counts.items() if arrived[kind] != n]
            raise MoveError("incomplete", "Not all records arrived at the host: " + ", ".join(wrong) + ".")
        self.state.update(stage="records_sent", counts=counts, task=None)

    def _send_records(self) -> None:
        self.on_progress("records", 0, 0)
        if self.state.data.get("task"):
            # Stopped while the host was importing: it went on without us.
            try:
                self._wait_for_records({"task": self.state.data["task"]}, self.state.data["counts"])
                return
            except MoveError as exc:
                if exc.code == "no_answer":
                    raise
                self.state.update(task=None)  # it failed, so send them again
        with tempfile.TemporaryDirectory(prefix="gramps-move-") as folder:
            path = os.path.join(folder, "tree.gramps")
            made = self.source.finish_task(self.source.json("POST", "/api/exporters/gramps/file"))
            self.source.download(made["url"], path)
            counts = count_xml_records(path)
            again = self.state.data["stage"] == "sending_records"
            if not again and any(self._host_counts().values()):
                raise MoveError("not_empty", "The family tree at the host isn't empty.")
            # An import is the light way to fill an empty tree. After one that
            # may have got partway, a restore makes the tree equal to the file
            # whatever is there, where a second import could double it.
            self.host.ensure_fresh()
            self.state.update(stage="sending_records", counts=counts)
            answer = self.host.start_task("/api/importers/gramps/file" + ("/restore" if again else ""), path)
        if isinstance(answer, dict) and isinstance(answer.get("task"), dict):
            self.state.update(task={"id": answer["task"]["id"]})
        self._wait_for_records(answer, counts)

    def _send_settings(self) -> None:
        self.on_progress("settings", 0, 0)
        settings = dict(self.source.json("GET", "/api/trees/-/config") or {})
        # never pass on someone's from an earlier move
        settings.pop("movedSettings", None)
        if self.browser_settings:
            # They wait among the tree's preferences until this person signs
            # in there, when the app offers them (MovedSettingsOffer.tsx).
            # Some are kept per tree, by its id.
            data = self.state.data
            text = json.dumps(self.browser_settings).replace(data["source_tree"], data["tree_id"])
            with_mine = {**settings, "movedSettings": {"username": data["username"], "file": json.loads(text)}}
            if len(json.dumps(with_mine).encode()) <= CONFIG_BYTES:
                settings = with_mine
            else:
                self.settings_too_big = True
        if settings:
            self.host.json("PUT", "/api/trees/-/config", settings, repeat=True)
        there = {(g["surname"], g["group"]) for g in self.host.json("GET", "/api/name-groups/")}
        for g in self.source.json("GET", "/api/name-groups/"):
            if (g["surname"], g["group"]) not in there:
                names = quote(g["surname"], safe=""), quote(g["group"], safe="")
                self.host.json("POST", "/api/name-groups/%s/%s" % names, repeat=True)

    def _missing(self) -> set[str]:
        rows = self.host.json("GET", "/api/media/?filemissing=true&keys=handle")
        return {row["handle"] for row in rows}

    def _send_media(self) -> list[dict]:
        """Send the files the host lacks. Returns those that couldn't be sent."""
        rows = self.source.json("GET", "/api/media/?keys=handle,gramps_id,path,checksum,mime")
        problems: dict[str, str] = {}
        waits = list(RETRY_WAITS)
        while True:
            missing = self._missing()
            todo = [row for row in rows if row["handle"] in missing and row["handle"] not in problems]
            if not todo:
                break
            try:
                self._send_files(todo, len(rows), len(rows) - len(missing), problems)
            except MoveError as exc:
                # Nothing is lost by asking the host again what it lacks.
                if not waits or not (exc.code == "no_answer" or exc.status in (400, 502, 503, 504)):
                    raise
                self.host.stop.wait(waits.pop(0))
                continue
            left = self._missing()
            stuck = [row["handle"] for row in todo if row["handle"] in left and row["handle"] not in problems]
            if len(stuck) == len([row for row in todo if row["handle"] not in problems]) or not waits:
                problems.update(dict.fromkeys(stuck, "the host didn't accept it"))
            elif stuck:
                waits.pop(0)
        self.on_progress("media", len(rows) - len(problems), len(rows))
        return [{**row, "problem": problems[row["handle"]]} for row in rows if row["handle"] in problems]

    def _send_files(self, todo: list[dict], total: int, there: int, problems: dict[str, str]) -> None:
        sent, taken = there, set()
        with tempfile.TemporaryDirectory(prefix="gramps-move-") as folder:
            one, zip_path = os.path.join(folder, "file"), os.path.join(folder, "media.zip")
            zipped: zipfile.ZipFile | None = None
            size = count = 0

            def flush() -> None:
                nonlocal zipped, size, count, sent
                if zipped is not None:
                    zipped.close()
                    zipped = None
                    answer = self.host.start_task(
                        "/api/media/archive/upload/zip", zip_path, "application/zip"
                    )
                    sent += self.host.finish_task(answer)["uploaded"]
                    size = count = 0
                self.on_progress("media", sent, total)

            self.on_progress("media", sent, total)
            for row in todo:
                # several records can share one file; the host fills them all
                if row["checksum"] and row["checksum"] in taken:
                    continue
                try:
                    checksum = self.source.download(f"/api/media/{quote(row['handle'])}/file", one)
                except MoveError as exc:
                    if exc.status is None:
                        raise
                    problems[row["handle"]] = "its file is missing here too"
                    continue
                if row["checksum"] == checksum:
                    name = checksum
                elif not row["checksum"] and safe_member_name(row["path"]):
                    name = row["path"]
                else:
                    # Changed since Gramps noted its checksum: the host would
                    # not recognize it, so it's sent as that record's new file.
                    try:
                        self.host.json("PUT", f"/api/media/{quote(row['handle'])}/file",
                                       file=one, kind=row["mime"] or "application/octet-stream")
                        sent += 1
                    except MoveError as exc:
                        if exc.status is None:
                            raise
                        problems[row["handle"]] = str(exc)
                    continue
                taken.add(name)
                length = os.path.getsize(one)
                if zipped is not None and (size + length > BATCH_BYTES or count >= BATCH_FILES):
                    flush()
                if zipped is None:
                    zipped = zipfile.ZipFile(zip_path, "w", zipfile.ZIP_STORED)
                zipped.write(one, name)
                size += length
                count += 1
            flush()


# -- the command ----------------------------------------------------------


def _ask(question: str, value: str | None = None, secret: bool = False) -> str:
    while not value:
        value = getpass.getpass(question + ": ") if secret else input(question + ": ").strip()
    return value


def _show(stage: str, done: int, total: int) -> None:
    text = f"{stage}: {done} of {total}" if total else f"{stage}..."
    print(time.strftime("%H:%M:%S"), text, flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Copy a family tree to a hosting service.")
    parser.add_argument("source", help="address of the server that has the tree")
    parser.add_argument("host", help="address of the host")
    parser.add_argument("--source-user", help="an owner's account of the tree")
    parser.add_argument("--username", help="the new account at the host")
    parser.add_argument("--email")
    parser.add_argument("--full-name")
    parser.add_argument("--state", help="where to note the progress")
    parser.add_argument("--ca-file", help="certificate of a test host")
    parser.add_argument("--yes", action="store_true", help="don't ask before starting")
    args = parser.parse_args(argv)
    env = os.environ
    stop = threading.Event()
    state = None
    try:
        source = Server(args.source, "The source server", stop)
        host = Server(args.host, "The host", stop, args.ca_file)
        source.sign_in(
            _ask("Your username here", args.source_user),
            _ask("Your password here", env.get("MOVE_SOURCE_PASSWORD"), secret=True),
        )
        probe = Move(source, host, State(os.devnull + ".none"))
        size = probe.tree_size()
        name = re.sub(r"[^\w-]", "", size["id"])
        state = State(args.state or os.path.join(
            os.path.expanduser("~"), ".gramps-connect-desktop", "moves", name + ".json"))
        move = Move(source, host, state, _show)
        print(f"{size['name']}: {size['people']:,} people, {size['media']:,} media files "
              f"({size['media_bytes'] / 1e6:,.0f} MB)")
        if state.data:
            print(f"Carrying on with the move to {state.data['host']} as {state.data['username']}.")
            move.resume(size, _ask("Your password at the host", env.get("MOVE_HOST_PASSWORD"), secret=True))
        else:
            info = move.host_info()
            problem = move.version_problem(info)
            if problem:
                raise MoveError("version", problem)
            if info["plans"]:
                smallest = move.smallest_plan(info["plans"], size)
                print(f"The smallest plan that fits: {smallest['name']}" if smallest
                      else "This tree is too big for every plan listed here.")
            code = _ask("Your code", env.get("MOVE_CODE"))
            plan = move.check_code(code)
            print(f"{info['name']}, {plan['name']}: up to {plan['max_people']:,} people "
                  f"and {plan['max_media_bytes'] / 1e6:,.0f} MB of media")
            problem = move.plan_problem(plan, size)
            if problem:
                raise MoveError("too_big", problem)
            print("Other people's accounts and the History don't move.")
            details = {
                "username": _ask("New username at the host", args.username),
                "email": _ask("Your e-mail address", args.email),
                "full_name": _ask("Your name", args.full_name),
                "password": _ask("New password at the host", env.get("MOVE_HOST_PASSWORD"), secret=True),
            }
            terms = info.get("terms_version") or ""
            if terms:
                print(f"By going on, you agree to the host's terms: {host.base}/hosting/terms")
            if not args.yes and input(f"Copy {size['name']} to {host.base}? [y/N] ").lower() != "y":
                return 1
            move.sign_up(code, size, agreed_terms=terms, **details)
        started = time.monotonic()
        result = move.send()
    except (KeyboardInterrupt, Stopped):
        print("\nStopped. Run the same command again to carry on.")
        return 130
    except MoveError as exc:
        print(f"\n{exc}", file=sys.stderr)
        if state and state.data:
            print("Run the same command again to carry on.", file=sys.stderr)
        return 1
    print(f"Done in {time.monotonic() - started:.0f} s: {result['url']}")
    if result["trial_ends"]:
        print(f"The free trial runs until {result['trial_ends'][:10]}.")
    for row in result["media_problems"]:
        print(f"  Not sent: {row['gramps_id']} {row['path']}: {row['problem']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
