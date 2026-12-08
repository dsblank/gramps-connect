"""Seeds the load-test stack with customer trees, the way a hosting signup
would: the site admin creates each tree (POST /api/trees/) and its Owner
(POST /api/users/<name>/), then the Owner imports a family file into it.

Writes trees.json (gitignored) -- one {tree_id, name, username, password,
source} entry per tree -- which locustfile.py reads to log in. Re-running
appends more trees; it never deletes any.

    python seed.py --file ../../../example/example.gramps:20
    python seed.py --file big-tree.gramps:2 --file ../../../example/example.gramps:30

Imports run on the Celery worker, one at a time per worker container; to
seed faster, temporarily scale it (`up -d --scale worker=4 worker`).
"""

import argparse
import json
import os
import secrets
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
TREES_JSON = os.path.join(HERE, "trees.json")
ROLE_OWNER = 4

_last_login = 0.0
_login_lock = threading.Lock()


def read_env(path):
    env = {}
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                env[key] = value
    return env


def login(base, username, password):
    """POST /api/token/, spaced and retried around its 1/second limit."""
    global _last_login
    for _ in range(30):
        with _login_lock:
            wait = 1.1 - (time.monotonic() - _last_login)
            if wait > 0:
                time.sleep(wait)
            _last_login = time.monotonic()
        res = requests.post(f"{base}/api/token/", json={"username": username, "password": password})
        if res.status_code == 429:
            continue
        res.raise_for_status()
        return res.json()["access_token"]
    sys.exit(f"login for {username} kept getting 429")


def wait_for_server(base, admin_user, admin_password):
    for _ in range(120):
        try:
            return login(base, admin_user, admin_password)
        except (requests.ConnectionError, requests.HTTPError):
            time.sleep(2)
    sys.exit(f"{base} never accepted the admin login -- is the stack up?")


def wait_for_task(base, token, task):
    """Polls /api/tasks/<id> until the import (and its follow-up indexing)
    finishes. Returns the task's final JSON."""
    while True:
        res = requests.get(f"{base}/api/tasks/{task['id']}", headers={"Authorization": f"Bearer {token}"})
        res.raise_for_status()
        status = res.json()
        if status["state"] in ("SUCCESS", "FAILURE", "REVOKED"):
            return status
        time.sleep(2)


def create_tree(base, admin_token, name, source):
    auth = {"Authorization": f"Bearer {admin_token}"}
    res = requests.post(f"{base}/api/trees/", json={"name": name}, headers=auth)
    res.raise_for_status()
    tree_id = res.json()["id"]
    username = f"owner-{name}"
    password = secrets.token_urlsafe(12)
    res = requests.post(
        f"{base}/api/users/{username}/",
        json={
            "email": f"{username}@loadtest.invalid",
            "full_name": username,
            "password": password,
            "role": ROLE_OWNER,
            "tree": tree_id,
        },
        headers=auth,
    )
    res.raise_for_status()
    return {"tree_id": tree_id, "name": name, "username": username, "password": password, "source": source}


def import_into(base, entry):
    token = login(base, entry["username"], entry["password"])
    extension = entry["source"].rsplit(".", 1)[-1]
    started = time.monotonic()
    with open(entry["source"], "rb") as f:
        res = requests.post(
            f"{base}/api/importers/{extension}/file",
            data=f,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/octet-stream"},
        )
    res.raise_for_status()
    body = res.json()
    if res.status_code == 202:
        status = wait_for_task(base, token, body["task"])
        if status["state"] != "SUCCESS":
            raise RuntimeError(f"import into {entry['name']} failed: {status.get('result')}")
    return time.monotonic() - started


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument(
        "--file",
        action="append",
        required=True,
        help="PATH[:COUNT] -- import PATH (.gramps, .ged, ...) into COUNT new trees (default 1); repeatable",
    )
    parser.add_argument("--base", default="http://127.0.0.1:5100")
    parser.add_argument("--env", default=os.path.join(HERE, ".env"))
    parser.add_argument("--parallel", type=int, default=1, help="imports in flight at once (match worker containers)")
    args = parser.parse_args()

    env = read_env(args.env)
    admin_token = wait_for_server(args.base, env["GRAMPSWEB_ADMIN_USER"], env["GRAMPSWEB_ADMIN_PASSWORD"])

    trees = json.load(open(TREES_JSON)) if os.path.exists(TREES_JSON) else []
    plan = []
    for spec in args.file:
        path, _, count = spec.partition(":")
        path = os.path.abspath(path)
        if not os.path.exists(path):
            sys.exit(f"no such file: {path}")
        plan += [path] * int(count or 1)

    new = []
    for source in plan:
        name = f"lt{len(trees) + len(new) + 1:04d}"
        new.append(create_tree(args.base, admin_token, name, source))
    # Saved before importing, so an interrupted run still knows its logins.
    json.dump(trees + new, open(TREES_JSON, "w"), indent=2)
    print(f"created {len(new)} trees, importing ({args.parallel} at a time)...")

    def run(entry):
        seconds = import_into(args.base, entry)
        print(f"  {entry['name']}: {os.path.basename(entry['source'])} imported in {seconds:.0f}s", flush=True)

    with ThreadPoolExecutor(max_workers=args.parallel) as pool:
        for future in [pool.submit(run, entry) for entry in new]:
            future.result()
    print(f"done -- {len(trees) + len(new)} trees in {TREES_JSON}")


if __name__ == "__main__":
    main()
