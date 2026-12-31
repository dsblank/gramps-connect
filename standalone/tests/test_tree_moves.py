"""tree_moves.py: the steps the Move to a Host… dialog starts, against the
stand-in servers of test_move_to_host.py."""

import json

import pytest

import move_to_host
from test_move_to_host import FILES, PLAN, Fake, move  # noqa: F401  (a fixture)
from tree_moves import TreeMoves

ACCOUNT = {"code": "c", "username": "new", "password": "pw2", "email": "e@example.com", "full_name": "Me"}
SETTINGS = {"format": "gramps-connect-settings", "settings": {"home:src": "I1"}}


@pytest.fixture
def moves(move, tmp_path):  # noqa: F811
    here, there = move.here, move.there
    real_here, real_there = here.answer, there.answer

    def answer_here(method, path, full, body):
        status, answer = real_here(method, path, full, body)
        if path == "/api/trees/-":
            answer = {**answer, "id": "src"}
        return status, answer

    def answer_there(method, path, full, body):
        if path == "/hosting/v1/codes/check":
            return 200, {"plan": PLAN}
        status, answer = real_there(method, path, full, body)
        if path == "/hosting/v1/info":
            answer = {**answer, "plans": [PLAN]}
        return status, answer

    here.answer, there.answer = answer_here, answer_there
    made = TreeMoves(lambda *parts: str(tmp_path.joinpath(*parts)), lambda: here.url)

    def step(action, body=None, tree="src"):
        assert made.begin(tree, action, lambda: "token", {"host": there.url, **(body or {})})
        made.thread.join(20)
        return made.status(tree)

    made.step, made.here, made.there = step, here, there
    return made


def test_look_code_and_move(moves):
    look = moves.step("look")
    assert look["look"]["size"]["people"] == 3 and look["look"]["smallest"] == "test"
    assert moves.step("code", {"code": "c"})["plan"]["fits"] is True
    done = moves.step("start", {**ACCOUNT, "settings": SETTINGS})
    assert done["error"] is None and done["saved"]["stage"] == "done"
    assert done["saved"]["media_problems"] == [] and done["saved"]["done_at"]
    assert moves.there.files == FILES
    assert moves.hosted("src") == {"host": moves.there.url, "tree_id": "t", "done_at": done["saved"]["done_at"]}
    moves.remove_banner("src")
    assert moves.hosted("src") is None


def test_browser_settings_wait_at_the_host(moves):
    moves.here.config["movedSettings"] = {"username": "someone else"}
    moves.step("start", {**ACCOUNT, "settings": SETTINGS})
    waiting = moves.there.config["movedSettings"]
    assert waiting["username"] == "new"
    assert waiting["file"]["settings"] == {"home:t": "I1"}  # the hosted tree's id
    assert moves.there.config["name_format"] == "%f"


def test_too_big_settings_do_not_stop_the_move(moves):
    big = {**SETTINGS, "settings": {"draft": "x" * move_to_host.CONFIG_BYTES}}
    saved = moves.step("start", {**ACCOUNT, "settings": big})["saved"]
    assert saved["stage"] == "done" and saved["settings_too_big"] is True
    assert "movedSettings" not in moves.there.config


def test_failed_move_carries_on_after_a_restart(moves, tmp_path):
    moves.there.fail["/api/media/archive/upload/zip"] = [(500, {})]
    failed = moves.step("start", ACCOUNT)
    assert failed["error"] and failed["saved"]["stage"] == "settings_sent"
    assert moves.hosted("src") is None
    moves.tree_id, moves.view = None, {}  # as after a restart
    assert moves.step("resume", {"password": "wrong"})["error"]["code"] == "wrong_password"
    assert moves.step("resume", {"password": "pw2"})["saved"]["stage"] == "done"
    assert moves.there.files == FILES
    assert "pw2" not in (tmp_path / "moves" / "src.json").read_text()


def test_refused_signup_leaves_no_move(moves):
    moves.there.users["new"] = "theirs"
    status = moves.step("start", ACCOUNT)
    assert status["error"]["code"] == "username_taken" and status["saved"] is None


def test_unsafe_address(moves):
    assert moves.step("look", {"host": "http://example.com"})["error"]["code"] == "bad_address"


def test_status_is_per_tree(moves):
    moves.step("look")
    other = moves.status("another")
    assert other["look"] is None and other["saved"] is None and not other["busy"]


def test_forget_keeps_the_old_notes(moves, tmp_path):
    moves.step("start", ACCOUNT)
    moves.forget("src")
    assert moves.status("src")["saved"] is None
    (old,) = (tmp_path / "moves").glob("*.old")
    assert json.loads(old.read_text())["stage"] == "done"
