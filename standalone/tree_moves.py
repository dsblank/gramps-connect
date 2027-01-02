"""Family Trees > Move to a Host…: the desktop server's side.

move_to_host.py does the work, over HTTP, against this very server. This
server answers one request at a time (launcher.main() says why), so nothing
here may wait for it inside a request: every step runs on a thread, and the
dialog asks GET /api/desktop/move how it's going.

One move at a time. What has been done is kept in moves/<tree id>.json in
the app's data folder, so a move carries on after the app was closed. The
password isn't in it: the person types it again.
"""

from __future__ import annotations

import os
import threading
import time
import traceback
from typing import Any, Callable

from move_to_host import Move, MoveError, Server, State, Stopped

MOVES_DIR = "moves"
# What the dialog can ask for, and the method that does it.
ACTIONS = {
    "look": "look",
    "code": "code",
    "email": "email",
    "confirm": "confirm",
    "request": "request",
    "start": "start",
    "resume": "resume",
}
MAX_PROBLEMS = 200


class TreeMoves:
    def __init__(self, data_path: Callable[..., str], own_url: Callable[[], str]) -> None:
        self.data_path, self.own_url = data_path, own_url
        self.lock = threading.Lock()
        self.thread: threading.Thread | None = None
        self.stop = threading.Event()
        # What the dialog shows, of the tree `tree_id`
        self.tree_id: str | None = None
        self.view: dict[str, Any] = {}

    # -- asked by the dialog ----------------------------------------------

    def state(self, tree_id: str) -> State:
        return State(self.data_path(MOVES_DIR, tree_id + ".json"))

    def busy(self) -> bool:
        return self.thread is not None and self.thread.is_alive()

    def status(self, tree_id: str) -> dict:
        saved = self.state(tree_id).data
        view = self.view if self.tree_id == tree_id else {}
        return {
            "busy": self.busy() and self.tree_id == tree_id,
            # another tree's move is running
            "other": self.busy() and self.tree_id != tree_id,
            **{key: view.get(key) for key in ("action", "look", "plan", "email", "requested", "progress", "error")},
            "saved": {
                key: saved.get(key)
                for key in ("host", "username", "tree_id", "stage", "done_at", "media_problems", "settings_too_big", "trial_ends")
            } if saved else None,
        }

    def hosted(self, tree_id: str) -> dict | None:
        """For the banner: where this tree has been moved to."""
        saved = self.state(tree_id).data
        if saved.get("stage") != "done" or saved.get("banner_removed"):
            return None
        return {"host": saved["host"], "tree_id": saved["tree_id"], "done_at": saved.get("done_at")}

    def remove_banner(self, tree_id: str) -> None:
        state = self.state(tree_id)
        if state.data:
            state.update(banner_removed=True)

    def forget(self, tree_id: str) -> None:
        """Start afresh, e.g. with another host. The hosted copy stays as it
        is; the old notes are set aside, not deleted."""
        path = self.state(tree_id).path
        if os.path.exists(path):
            os.replace(path, f"{path[:-5]}.{int(time.time())}.old")
        if self.tree_id == tree_id:
            self.view = {}

    def request_stop(self, tree_id: str) -> None:
        if self.tree_id == tree_id:
            self.stop.set()

    # -- the steps --------------------------------------------------------

    def begin(self, tree_id: str, action: str, make_token: Callable[[], str], body: dict) -> bool:
        """Start a step on a thread. False if one is running already."""
        step = getattr(self, "_" + ACTIONS[action])
        with self.lock:
            if self.busy():
                return False
            if self.tree_id != tree_id or action == "look":
                self.view = {}
            self.tree_id = tree_id
            self.view.update(action=action, error=None, progress=None)
            self.stop = threading.Event()
            self.thread = threading.Thread(target=self._run, args=(step, make_token, body), daemon=True)
            self.thread.start()
        return True

    def _run(self, step: Callable, make_token: Callable[[], str], body: dict) -> None:
        try:
            assert self.tree_id is not None
            state = self.state(self.tree_id)
            host = Server(state.data.get("host") or str(body.get("host") or ""), "The host", self.stop)
            source = Server(self.own_url(), "Gramps Connect", self.stop, own=make_token)
            step(Move(source, host, state, self._progress), body)
        except Stopped:
            self.view["error"] = {"code": "stopped", "message": "Stopped."}
        except MoveError as exc:
            if exc.code == "wrong_email_code" and self.view.get("action") != "confirm":
                self.view["email"] = None  # it got too old meanwhile: send another
            self.view["error"] = {"code": exc.code, "message": str(exc)}
        except Exception as exc:  # pylint: disable=broad-except
            traceback.print_exc()
            self.view["error"] = {"code": "unexpected", "message": f"{type(exc).__name__}: {exc}"}

    def _progress(self, stage: str, done: int, total: int) -> None:
        self.view["progress"] = {"stage": stage, "done": done, "total": total}

    def _look(self, move: Move, body: dict) -> None:
        info, size = move.host_info(), move.tree_size()
        smallest = move.smallest_plan(info["plans"], size)
        self.view["look"] = {
            "host": move.host.base,
            "name": info["name"],
            # The host's page /hosting/terms, if it has one.
            "terms_version": info.get("terms_version"),
            "min_password_length": info.get("min_password_length", 8),
            "plans": [{**plan, "fits": move.plan_problem(plan, size) is None} for plan in info["plans"]],
            # Free trials without a code: {"days", "open"}, or None.
            "trials": info.get("trials"),
            "smallest": smallest["id"] if smallest else None,
            "version_problem": move.version_problem(info),
            "size": size,
        }

    def _code(self, move: Move, body: dict) -> None:
        self.view["plan"] = None
        plan = move.check_code(str(body.get("code") or ""))
        self.view["plan"] = {**plan, "fits": move.plan_problem(plan, move.tree_size()) is None}

    def _email(self, move: Move, body: dict) -> None:
        """Send a code to the person's address, to show that it's theirs."""
        address = str(body.get("email") or "").strip()
        self.view["email"] = None
        move.send_email_code(address)
        self.view["email"] = {"address": address, "confirmed": False, "trial_used": False}

    def _confirm(self, move: Move, body: dict) -> None:
        address = str(body.get("email") or "").strip()
        answer = move.check_email_code(address, str(body.get("email_code") or ""))
        self.view["email"] = {"address": address, "confirmed": True, "trial_used": answer["trial_used"]}

    def _request(self, move: Move, body: dict) -> None:
        """Ask for a trial of a plan the host approves first."""
        fields = {key: str(body.get(key) or "") for key in ("plan", "email", "email_code", "full_name")}
        move.ask_for_trial(size=move.tree_size(), **fields)
        self.view["requested"] = {"plan": fields["plan"], "email": fields["email"]}

    def _start(self, move: Move, body: dict) -> None:
        if move.state.data:
            raise MoveError("other_move", "This tree already has a move.")
        info, size = move.host_info(), move.tree_size()
        code, plan_id = str(body.get("code") or ""), str(body.get("plan") or "")
        problem = move.version_problem(info)
        if problem:
            raise MoveError("version", problem)
        plan = move.check_code(code) if code else next((p for p in info["plans"] if p["id"] == plan_id), None)
        if plan is None:
            raise MoveError("unknown_plan", "This host has no such plan.")
        problem = move.plan_problem(plan, size)
        if problem:
            raise MoveError("too_big", problem)
        agreed = str(body.get("agreed_terms") or "")
        terms = info.get("terms_version") or ""
        if agreed != terms:
            # They changed after the host was looked at: the dialog asks again.
            self.view["look"] = {**(self.view["look"] or {}), "terms_version": terms or None}
            raise MoveError("terms_not_agreed", "Please read the host's terms and agree to them first.")
        fields = {key: str(body.get(key) or "") for key in ("username", "password", "email", "full_name", "email_code")}
        move.sign_up(code, size, plan=plan_id, agreed_terms=agreed, **fields)
        self._send(move, body)

    def _resume(self, move: Move, body: dict) -> None:
        if not move.state.data:
            raise MoveError("no_move", "There is no move to carry on with.")
        move.resume(move.tree_size(), str(body.get("password") or ""))
        self._send(move, body)

    def _send(self, move: Move, body: dict) -> None:
        settings = body.get("settings")
        move.browser_settings = settings if isinstance(settings, dict) else None
        result = move.send()
        move.state.update(
            done_at=int(time.time()),
            media_problems=[
                {key: row[key] for key in ("handle", "gramps_id", "path", "problem")}
                for row in result["media_problems"][:MAX_PROBLEMS]
            ],
            trial_ends=result["trial_ends"],
            settings_too_big=move.settings_too_big or bool(move.state.data.get("settings_too_big")),
        )


def install(app, moves: TreeMoves) -> None:
    """Add the endpoints, beside gramps_trees.install()'s."""
    from flask import Blueprint, jsonify, request
    from flask_jwt_extended import get_jwt, get_jwt_identity, verify_jwt_in_request
    from gramps_webapi.api.auth import has_permissions
    from gramps_webapi.api.resources.token import get_tokens
    from gramps_webapi.api.util import get_tree_from_jwt
    from gramps_webapi.auth.const import PERM_ADD_TREE

    bp = Blueprint("tree_moves", __name__, url_prefix="/api/desktop")

    def error(status: int, code: str, message: str):
        response = jsonify({"code": status, "error": code, "message": message})
        response.status_code = status
        return response

    @bp.get("/move")
    def move_status():
        verify_jwt_in_request()
        tree_id = get_tree_from_jwt() or ""
        answer = {"hosted": moves.hosted(tree_id)}
        if has_permissions([PERM_ADD_TREE]):
            answer.update(moves.status(tree_id))
        return jsonify(answer)

    @bp.post("/move/<action>")
    def move_action(action: str):
        verify_jwt_in_request()
        # The whole tree leaves the computer, private records too.
        if not has_permissions([PERM_ADD_TREE]):
            return error(403, "forbidden", "Only the site administrator can do this.")
        tree_id = get_tree_from_jwt()
        if not tree_id:
            return error(409, "no_tree", "Open a family tree first.")
        body = request.get_json(silent=True) or {}
        if action == "stop":
            moves.request_stop(tree_id)
        elif action == "remove-banner":
            moves.remove_banner(tree_id)
        elif action == "forget":
            if moves.busy():
                return error(409, "busy", "Another step is still running.")
            moves.forget(tree_id)
        elif action in ACTIONS:
            user_id, permissions = get_jwt_identity(), list(get_jwt()["permissions"])

            def make_token() -> str:
                # Always for the tree the move began with, even if this
                # person has switched to another one since.
                with app.app_context():
                    return get_tokens(user_id=user_id, permissions=permissions, tree_id=tree_id)["access_token"]

            if not moves.begin(tree_id, action, make_token, body):
                return error(409, "busy", "Another step is still running.")
        else:
            return error(404, "not_found", "No such step.")
        return jsonify(moves.status(tree_id))

    app.register_blueprint(bp)
