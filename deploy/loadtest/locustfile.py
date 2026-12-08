"""Locust scenarios for capacity-testing a multi-tree gramps-web-api stack
with gramps-connect's real request mix. See README.md for how to run it.

Two kinds of simulated browser tab, both spread round-robin over the trees
in trees.json (made by seed.py):

- Researcher: someone actively using the app. Loads the app, then every
  THINK seconds opens a record, switches list view, runs a search, or (rarely)
  saves an edit -- the same requests gramps-connect sends for each, with the
  list-view bodies taken from views.json (dump-views.ts) so they match the
  app. Its open tab also polls for changes every 5 s, like historyPoll.ts.
- IdleTab: a tab left open and unattended but still on screen. Loads once,
  then only polls every 5 s. (A hidden tab stops polling altogether, see
  historyPoll.ts, so it costs nothing after its page load.)

Tunables (environment variables):
  LOADTEST_THINK_MIN / _MAX  seconds between a researcher's actions (5 / 30)
  LOADTEST_COLD_VIEW         chance a view's first open this session has no
                             browser cache and downloads the whole table (0.3)
  LOADTEST_WRITES            1 to include the occasional person save (1)
  LOADTEST_RESEARCHER_WEIGHT / LOADTEST_IDLE_WEIGHT   tab mix (1 / 1)
"""

import itertools
import json
import os
import random
import time

import gevent
from gevent.lock import Semaphore
from locust import HttpUser, between, constant, task

HERE = os.path.dirname(os.path.abspath(__file__))
_views_json = json.load(open(os.path.join(HERE, "views.json")))
VIEWS = {v["key"]: v for v in _views_json["views"]}
NAME_FORMAT = _views_json["name_format_param"]
TREES = json.load(open(os.path.join(HERE, "trees.json")))

THINK_MIN = float(os.environ.get("LOADTEST_THINK_MIN", "5"))
THINK_MAX = float(os.environ.get("LOADTEST_THINK_MAX", "30"))
COLD_VIEW = float(os.environ.get("LOADTEST_COLD_VIEW", "0.3"))
WRITES = os.environ.get("LOADTEST_WRITES", "1") == "1"

# historyPoll.ts / cacheMeta.ts constants.
POLL_SECONDS = 5
POLL_PAGESIZE = 500
STALE_CHECK_PAGESIZE = 100
# api.ts's PAGE_SIZE.
PAGE_SIZE = 1000
# Views a researcher moves between (the sidebar's object views).
BROWSE_VIEWS = ["person", "family", "event", "place", "source", "citation", "media", "note"]
# Access tokens live 15 min (gramps-web-api's JWT_ACCESS_TOKEN_EXPIRES).
TOKEN_REFRESH_SECONDS = 10 * 60

_tree_cycle = itertools.cycle(TREES)


class TreeSession:
    """One logged-in Owner per tree, shared by every simulated tab on it --
    /api/token/ is limited to 1/second per client IP, and the load
    generator is a single IP, so tabs can't each log in."""

    _sessions = {}
    _create_lock = Semaphore()
    _login_lock = Semaphore()
    _last_login = 0.0

    def __init__(self, client, tree):
        self.tree = tree
        self.lock = Semaphore()
        self._login(client)
        # A sample of real handles and surnames to open and search for.
        res = client.post(
            "/api/people/query/",
            json={"select": ["handle", "surname"], "order_by": [{"column": "surname", "direction": "asc"}], "limit": PAGE_SIZE},
            headers=self.auth(client),
            name="[setup] people sample",
        )
        items = res.json()["items"] if res.ok else []
        self.person_handles = [item["handle"] for item in items] or [None]
        self.surnames = sorted({item["surname"] for item in items if item.get("surname")}) or ["smith"]

    @classmethod
    def get(cls, client, tree):
        with cls._create_lock:
            if tree["tree_id"] not in cls._sessions:
                cls._sessions[tree["tree_id"]] = cls(client, tree)
            return cls._sessions[tree["tree_id"]]

    def _login(self, client):
        for _ in range(60):
            with TreeSession._login_lock:
                wait = 1.1 - (time.monotonic() - TreeSession._last_login)
                if wait > 0:
                    gevent.sleep(wait)
                TreeSession._last_login = time.monotonic()
            res = client.post(
                "/api/token/",
                json={"username": self.tree["username"], "password": self.tree["password"]},
                name="[setup] login",
            )
            if res.status_code == 429:
                continue
            res.raise_for_status()
            body = res.json()
            self.access, self.refresh, self.issued = body["access_token"], body["refresh_token"], time.monotonic()
            return
        raise RuntimeError(f"could not log in to {self.tree['name']}")

    def auth(self, client):
        with self.lock:
            if time.monotonic() - self.issued > TOKEN_REFRESH_SECONDS:
                res = client.post(
                    "/api/token/refresh/", headers={"Authorization": f"Bearer {self.refresh}"}, name="/api/token/refresh/"
                )
                res.raise_for_status()
                self.access, self.issued = res.json()["access_token"], time.monotonic()
            return {"Authorization": f"Bearer {self.access}"}


class Tab(HttpUser):
    abstract = True

    def on_start(self):
        self.session = TreeSession.get(self.client, next(_tree_cycle))
        self.after_id = 0
        self.etag = None
        self.page_load()

    def get(self, path, name, **kwargs):
        return self.client.get(path, headers={**self.session.auth(self.client), **kwargs.pop("headers", {})}, name=name, **kwargs)

    def post(self, path, name, body):
        return self.client.post(path, json=body, headers=self.session.auth(self.client), name=name)

    def page_load(self):
        """What App.tsx fetches before the first view shows."""
        self.get("/api/metadata/", "/api/metadata/")
        self.get("/api/trees/-/config", "/api/trees/-/config")
        self.get("/api/name-formats/", "/api/name-formats/")
        res = self.get("/api/transactions/history/?page=1&pagesize=1&sort=-id", "/api/transactions/history/ [latest]")
        if res.ok and res.json():
            self.after_id = res.json()[0]["id"]

    def poll_history(self):
        """One historyPoll.ts tick: a bodyless 304 unless something changed."""
        headers = {"If-None-Match": self.etag} if self.etag else {}
        res = self.get(
            f"/api/transactions/history/?after_id={self.after_id}&sort=id&page=1&pagesize={POLL_PAGESIZE}",
            "/api/transactions/history/ [poll]",
            headers=headers,
        )
        if res.status_code == 200:
            self.etag = res.headers.get("ETag")
            transactions = res.json()
            if transactions:
                self.after_id = max(t["id"] for t in transactions)


class Researcher(Tab):
    weight = int(os.environ.get("LOADTEST_RESEARCHER_WEIGHT", "1"))
    wait_time = between(THINK_MIN, THINK_MAX)

    def on_start(self):
        self.cached_views = set()
        super().on_start()
        self.poller = gevent.spawn(self._poll_forever)

    def on_stop(self):
        self.poller.kill()

    def _poll_forever(self):
        while True:
            gevent.sleep(POLL_SECONDS)
            self.poll_history()

    def page_load(self):
        super().page_load()
        # Home page: recently changed (homeStats.ts), then the People view.
        # No name_format: /api/search/ rejects it (see homeStats.ts).
        self.get("/api/search/?query=*&sort=-change&profile=self&page=1&pagesize=30", "/api/search/ [recent]")
        self.open_view("person")

    def download(self, view, where_expr, label):
        """ViewStore.runQuery(): the first page with a count, then every
        remaining page back to back until the whole result set is local."""
        body = dict(view["body"], limit=PAGE_SIZE, count=True)
        if where_expr:
            body["where_expr"] = f"({body['where_expr']}) and ({where_expr})" if "where_expr" in view["body"] else where_expr
        name = f"{view['endpoint']} [{label}]"
        res = self.post(view["endpoint"], name, body)
        body["count"] = False
        while res.ok and res.json().get("next_after"):
            body["after"] = res.json()["next_after"]
            res = self.post(view["endpoint"], name, body)

    def open_view(self, key):
        """ensureLoaded(): a browser with no cache for this view downloads it
        whole; one with a cache only checks it against recent changes."""
        view = VIEWS[key]
        if key not in self.cached_views and random.random() < COLD_VIEW:
            self.download(view, None, "full download")
        else:
            self.get(
                f"/api/transactions/history/?after_id={self.after_id}&sort=id&page=1&pagesize={STALE_CHECK_PAGESIZE}",
                "/api/transactions/history/ [cache check]",
            )
        self.cached_views.add(key)

    @task(10)
    def open_person(self):
        """Selecting a row: RelatedPanel's fetchObjectExtended()."""
        handle = random.choice(self.session.person_handles)
        if handle:
            self.get(f"/api/people/{handle}?extend=all&profile=all&backlinks=1&{NAME_FORMAT}", "/api/people/<h> [detail]")

    @task(3)
    def switch_view(self):
        self.open_view(random.choice(BROWSE_VIEWS))

    @task(2)
    def search_people(self):
        """FilterBar's plain-text search re-downloads the matching rows."""
        term = random.choice(self.session.surnames)[:4].lower()
        expr = VIEWS["person"]["search_where_expr"].replace("smith", term)
        self.download(VIEWS["person"], expr, "search")

    @task(1)
    def save_person(self):
        """An unchanged save still writes a transaction, which every other
        tab on this tree then picks up on its next poll."""
        handle = random.choice(self.session.person_handles)
        if not (WRITES and handle):
            return
        res = self.get(f"/api/people/{handle}", "/api/people/<h>")
        if res.ok:
            self.client.put(
                f"/api/people/{handle}", json=res.json(), headers=self.session.auth(self.client), name="/api/people/<h> [save]"
            )


class IdleTab(Tab):
    weight = int(os.environ.get("LOADTEST_IDLE_WEIGHT", "1"))
    wait_time = constant(POLL_SECONDS)

    @task
    def poll(self):
        self.poll_history()
