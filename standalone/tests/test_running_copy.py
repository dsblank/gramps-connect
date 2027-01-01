import io
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
from wsgiref.simple_server import WSGIRequestHandler, make_server

import launcher
import pytest
import running_copy
from running_copy import CannotTakeOver, RunningCopy, make_way


class App:
    """Stands in for gramps-web-api."""

    def __init__(self):
        self.seen = []
        self.wait = threading.Event()
        self.wait.set()

    def wsgi_app(self, environ, start_response):
        self.seen.append(environ["PATH_INFO"])
        self.wait.wait(10)
        start_response("404 Not Found", [("Content-Length", "0")])
        return [b""]


class Quiet(WSGIRequestHandler):
    def log_message(self, *args):
        pass


@pytest.fixture
def running(tmp_path):
    """A copy that runs, and what it's like to start another one."""
    app = App()
    server = make_server("127.0.0.1", 0, lambda *args: app.wsgi_app(*args), handler_class=Quiet)
    port = server.server_port
    copy = RunningCopy(str(tmp_path), port, shared=False)
    copy.install(app)
    copy.note()
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
    thread.start()
    copy.app, copy.url, copy.folder = app, f"http://127.0.0.1:{port}", tmp_path
    copy.start_another = lambda folder=tmp_path: make_way(str(folder), port, copy.url, copy.stop.is_set)
    yield copy
    app.wait.set()
    server.shutdown()
    server.server_close()


def other_version(copy):
    copy.build = "older"


def test_the_same_version_is_opened(running):
    assert running.start_another() == "open"
    assert not running.stop.is_set()


def test_another_version_makes_way(running):
    other_version(running)
    assert running.start_another() == "stopped"


@pytest.mark.parametrize("why, message", [
    ("busy", running_copy.BUSY), ("window", running_copy.IN_WINDOW), ("_shared", running_copy.SHARED),
])
def test_it_stays_when_stopping_could_lose_something(running, why, message):
    other_version(running)
    setattr(running, why, (lambda: True) if why == "busy" else True)
    with pytest.raises(CannotTakeOver) as raised:
        running.start_another()
    assert str(raised.value) == message
    assert not running.stop.is_set()


def test_the_same_version_with_a_window_is_pointed_out(running):
    running.window = True
    with pytest.raises(CannotTakeOver, match="Look for its window"):
        running.start_another()


def test_one_that_does_not_answer_is_busy(running, monkeypatch):
    other_version(running)
    monkeypatch.setattr(running_copy, "ANSWER_SECONDS", 0.3)
    running.app.wait.clear()  # an import, which holds up every other request
    threading.Thread(target=running_copy._answers, args=(running.url,), daemon=True).start()
    while not running.app.seen:
        time.sleep(0.01)
    with pytest.raises(CannotTakeOver, match="import"):
        running.start_another()
    # The one that gave up must not stop it later.
    running.app.wait.set()
    time.sleep(0.5)
    assert not running.stop.is_set()


def test_only_who_can_read_the_folder_can_stop_it(running, tmp_path):
    other_version(running)
    assert running_copy._ask(running.url, "wrong") is None
    assert running.start_another(tmp_path / "elsewhere") == "unknown"
    assert not running.stop.is_set()
    if sys.platform != "win32":
        assert os.stat(running._path).st_mode & 0o077 == 0


def test_nothing_else_is_answered_while_stopping(running):
    running.stop.set()
    said = []
    body = running.app.wsgi_app(
        {"PATH_INFO": "/api/people/", "REQUEST_METHOD": "GET", "wsgi.input": io.BytesIO()},
        lambda status, headers: said.append(status),
    )
    assert said == ["503 Service Unavailable"] and json.loads(b"".join(body))
    assert running.app.seen == []


def test_the_note_is_removed_only_by_its_owner(running):
    newer = RunningCopy(str(running.folder), int(running.url.rsplit(":", 1)[1]), shared=False)
    newer.note()
    running.forget()
    assert os.path.exists(newer._path)
    newer.forget()
    assert not os.path.exists(newer._path)


OLD = """
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header("Content-Length", "0"); self.end_headers()
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", 0), H)
print(s.server_port, flush=True)
try: s.serve_forever()
except KeyboardInterrupt: pass
"""


@pytest.fixture
def older(tmp_path):
    """A process with the app's name, from before it could be asked."""
    program = tmp_path / running_copy.PROGRAM
    shutil.copy(os.path.realpath(sys.executable), program)
    started = []

    def start(*args):
        env = os.environ | {"GRAMPS_CONNECT_DESKTOP_DIR": str(tmp_path), "PYTHONHOME": sys.base_prefix,
                            "LD_LIBRARY_PATH": os.path.join(sys.base_prefix, "lib")}
        process = subprocess.Popen([program, "-c", OLD, *args], env=env, stdout=subprocess.PIPE, text=True)
        started.append(process)
        port = int(process.stdout.readline())
        return process, lambda folder=tmp_path: make_way(
            str(folder), port, f"http://127.0.0.1:{port}", lambda: process.poll() is not None
        )

    yield start
    for process in started:
        process.kill()
        process.wait()


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="needs /proc")
def test_an_older_copy_is_found_and_stopped(older, tmp_path):
    process, start_another = older()
    assert start_another(tmp_path / "other-data") == "unknown"
    assert process.poll() is None
    os.remove(tmp_path / running_copy.PROGRAM)  # as after installing the new version
    assert start_another() == "stopped"


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="needs /proc")
def test_an_older_copy_shared_with_the_network_stays(older):
    process, start_another = older("--host", "0.0.0.0")
    with pytest.raises(CannotTakeOver, match="other computers"):
        start_another()
    assert process.poll() is None


def test_another_program_is_left_alone(tmp_path):
    with socket.socket() as other:
        other.bind(("127.0.0.1", 0))
        other.listen(1)
        port = other.getsockname()[1]
        assert make_way(str(tmp_path), port, f"http://127.0.0.1:{port}", lambda: False) == "unknown"


def test_waiting_ends_when_a_newer_version_was_started(capsys):
    stop = threading.Event()
    stop.set()
    launcher.wait_for_shutdown(threading.current_thread(), stop)
    assert "this one stops" in capsys.readouterr().out
