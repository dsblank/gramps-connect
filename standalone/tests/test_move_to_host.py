"""move_to_host.py against two small stand-in servers."""

import gzip
import hashlib
import io
import json
import re
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

import move_to_host
from move_to_host import Move, MoveError, Server, State, Stopped, check_address, count_xml_records

FILES = {f"m{n}": b"file %d " % n * 50 for n in range(6)}
PLAN = {"id": "test", "name": "Test", "max_people": 10, "max_media_bytes": 10_000}


def md5(data):
    return hashlib.md5(data).hexdigest()


def xml(people=3):
    rows = [f'<person handle="_p{n}" id="I{n}"><eventref hlink="_e"/></person>' for n in range(people)]
    rows += [f'<object handle="_{h}"><file/></object>' for h in FILES]
    return gzip.compress("\n".join(rows).encode())


class Fake:
    """Both kinds of server at once; `host` ones start empty."""

    def __init__(self, name):
        self.name, self.schema, self.version = name, 21, "6.0.8"
        self.people, self.files, self.media = 0, {}, []
        self.config, self.groups, self.calls, self.fail = {}, [], [], {}
        self.users = {}
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def handle_any(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                path = self.path.split("?")[0]
                fake.calls.append((self.command, self.path))
                failures = fake.fail.get(path)
                if failures:
                    status, answer = failures.pop(0)
                else:
                    status, answer = fake.answer(self.command, path, self.path, body)
                data = answer if isinstance(answer, bytes) else json.dumps(answer).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(data)

            do_HEAD = do_GET = do_POST = do_PUT = handle_any

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()

    def answer(self, method, path, full, body):
        if path == "/hosting/v1/info":
            return 200, {"api_version": 1, "name": "Host", "gramps_version": self.version, "plans": []}
        if path == "/hosting/v1/signups":
            user = json.loads(body)
            if user["username"] in self.users:
                return 409, {"error": {"code": "username_taken", "message": "Taken."}}
            self.users[user["username"]] = user["password"]
            self.name = user["tree_name"]
            return 201, {"tree_id": "t"}
        if path == "/api/token/":
            user = json.loads(body)
            if self.users.get(user["username"]) != user["password"]:
                return 403, {"error": {"code": 403, "message": "Invalid"}}
            return 200, {"access_token": "a", "refresh_token": "r"}
        if path == "/api/token/refresh/":
            return 200, {"access_token": "a2"}
        if path == "/api/trees/-":
            return 200, {"id": "t", "name": self.name, "usage_media": 2000}
        if path == "/api/trees/-/config":
            if method == "PUT":
                self.config = json.loads(body)
            return 200, self.config
        if path == "/api/metadata/":
            return 200, {
                "gramps": {"version": self.version},
                "database": {"actual_schema": self.schema},
                "object_counts": {"people": self.people, "media": len(self.media)},
            }
        if path == "/api/name-groups/":
            return 200, self.groups
        if path.startswith("/api/name-groups/"):
            self.groups.append(dict(zip(("surname", "group"), path.split("/")[3:])))
            return 201, {}
        if path == "/api/exporters/gramps/file":
            return 201, {"url": "/export"}
        if path == "/export":
            return 200, xml()
        if path.startswith("/api/importers/gramps/file"):
            text = gzip.decompress(body).decode()
            self.people = text.count("<person")
            self.media = [
                {"handle": h, "gramps_id": h, "path": h + ".jpg", "checksum": md5(d), "mime": "image/jpeg"}
                for h, d in FILES.items()
            ]
            return 202, {"task": {"id": "x"}}
        if path == "/api/tasks/x":
            return 200, {"state": "SUCCESS", "result_object": {}}
        if path == "/api/media/":
            missing = "filemissing" in full
            return 200, [m for m in self.media if not missing or m["handle"] not in self.files]
        if path == "/api/media/archive/upload/zip":
            with zipfile.ZipFile(io.BytesIO(body)) as z:
                sums = {md5(z.read(n)): z.read(n) for n in z.namelist()}
            fresh = [m for m in self.media if m["checksum"] in sums and m["handle"] not in self.files]
            self.files.update({m["handle"]: sums[m["checksum"]] for m in fresh})
            return 201, {"uploaded": len(fresh)}
        handle = re.fullmatch(r"/api/media/(\w+)/file", path)[1]
        if method == "PUT":
            self.files[handle] = body
            return 200, []
        return (200, self.files[handle]) if handle in self.files else (404, {})


@pytest.fixture
def move(tmp_path, monkeypatch):
    monkeypatch.setattr(move_to_host, "RETRY_WAITS", (0, 0, 0))
    monkeypatch.setattr(move_to_host, "BATCH_FILES", 2)
    monkeypatch.setattr(move_to_host, "BUSY_WAIT", 0)
    here, there = Fake("Smith"), Fake("")
    here.users["me"] = "pw"
    here.answer("POST", "/api/importers/gramps/file", "", xml())
    here.files = dict(FILES)
    here.config, here.groups = {"name_format": "%f"}, [{"surname": "Smyth", "group": "Smith"}]

    def make(start=True):
        stop = threading.Event()
        source, host = Server(here.url, "Source", stop), Server(there.url, "Host", stop)
        source.sign_in("me", "pw")
        made = Move(source, host, State(str(tmp_path / "state.json")))
        if start:
            made.sign_up("code", made.tree_size(), "new", "pw2", "e@example.com", "Me")
        return made

    make.here, make.there = here, there
    make.state_file = tmp_path / "state.json"
    yield make
    here.server.shutdown()
    there.server.shutdown()


def paths(fake, start):
    return [p for m, p in fake.calls if p.startswith(start)]


def test_moves_everything(move):
    result = move().send()
    assert result["media_problems"] == []
    assert move.there.people == 3 and move.there.files == FILES
    assert move.there.config == {"name_format": "%f"}
    assert move.there.groups == move.here.groups
    assert len(paths(move.there, "/api/media/archive")) == 3  # two files in each
    assert "pw" not in move.state_file.read_text()


def test_source_is_only_read(move):
    move().send()
    writes = {(m, p) for m, p in move.here.calls if m != "GET"}
    assert writes == {("POST", "/api/token/"), ("POST", "/api/exporters/gramps/file")}


def test_stop_and_resume_media(move):
    first = move()

    def stop_after_a_batch(stage, done, total):
        if stage == "media" and done >= 2:
            first.host.stop.set()

    first.on_progress = stop_after_a_batch
    with pytest.raises(Stopped):
        first.send()
    assert 0 < len(move.there.files) < 6
    imports = len(paths(move.there, "/api/importers"))
    second = move(start=False)
    second.resume(second.tree_size(), "pw2")
    second.send()
    assert move.there.files == FILES
    assert len(paths(move.there, "/api/importers")) == imports  # records not sent again
    assert len(paths(move.there, "/api/media/archive")) == 3  # and no file twice


def test_interrupted_import_is_repaired_by_a_restore(move):
    move.there.fail["/api/importers/gramps/file"] = [(500, {})]
    with pytest.raises(MoveError):
        move().send()
    second = move(start=False)
    second.resume(second.tree_size(), "pw2")
    second.send()
    assert paths(move.there, "/api/importers")[-1].endswith("/restore")


def test_resume_waits_for_the_import_that_was_running(move):
    first = move()
    first.on_progress = lambda stage, done, total: None
    real = first.host.finish_task

    def stop(answer, on_progress=None):
        first.host.stop.set()
        return real(answer, on_progress)

    first.host.finish_task = stop
    with pytest.raises(Stopped):
        first.send()
    second = move(start=False)
    second.resume(second.tree_size(), "pw2")
    second.send()
    assert len(paths(move.there, "/api/importers")) == 1
    assert move.there.files == FILES


def test_waits_while_the_host_is_busy_with_the_tree(move):
    busy = (409, {"error": {"code": 409, "message": "Another task is already running on this tree"}})
    move.there.fail["/api/importers/gramps/file"] = [busy, busy]
    move.there.fail["/api/media/archive/upload/zip"] = [busy]
    move().send()
    assert move.there.people == 3 and move.there.files == FILES


def test_import_is_never_sent_twice_by_itself(move):
    move.there.fail["/api/importers/gramps/file"] = [(502, {})]
    with pytest.raises(MoveError):
        move().send()
    assert len(paths(move.there, "/api/importers")) == 1


def test_tree_with_records_is_left_alone(move):
    started = move()
    move.there.people = 1
    with pytest.raises(MoveError) as info:
        started.send()
    assert info.value.code == "not_empty"
    assert not paths(move.there, "/api/importers")


def test_missing_records_are_noticed(move):
    started, real = move(), move.there.answer

    def lose_one(method, path, full, body):
        answer = real(method, path, full, body)
        if path.startswith("/api/importers"):
            move.there.people -= 1
        return answer

    move.there.answer = lose_one
    with pytest.raises(MoveError, match="people 2 of 3"):
        started.send()
    assert started.state.data["stage"] == "sending_records"


@pytest.mark.parametrize("schema, sent", [(20, False), (None, False), (21, True), (22, True)])
def test_data_version(move, schema, sent):
    move.there.schema = schema
    started = move()
    if sent:
        started.send()
    else:
        with pytest.raises(MoveError) as info:
            started.send()
        assert info.value.code == "version"
    assert bool(paths(move.there, "/api/importers")) == sent


@pytest.mark.parametrize("version, ok", [("5.2.4", False), ("6.0.1", True), ("6.1.0", True), (None, True)])
def test_gramps_version_before_signing_up(move, version, ok):
    move.there.version = version
    probe = move(start=False)
    assert (probe.version_problem(probe.host_info()) is None) == ok


def test_plan_limits():
    size = {"people": 11, "media_bytes": 5}
    assert "11 people" in Move.plan_problem(PLAN, size)
    assert "media files" in Move.plan_problem(PLAN, {"people": 1, "media_bytes": 20_000})
    assert Move.plan_problem(PLAN, {"people": 10, "media_bytes": 10_000}) is None


@pytest.mark.parametrize(
    "people, media_bytes, name",
    [(400, 10, "Family"), (501, 10, "Clan"), (400, 2_000, "Clan"), (9_000, 10, None), (1, 9_000, None)],
)
def test_smallest_plan(people, media_bytes, name):
    plans = [
        {"name": "Clan", "max_people": 2500, "max_media_bytes": 5_000},
        {"name": "Family", "max_people": 500, "max_media_bytes": 1_000},
    ]
    plan = Move.smallest_plan(plans, {"people": people, "media_bytes": media_bytes})
    assert (plan and plan["name"]) == name


def test_media_is_measured_when_the_server_does_not_know(move):
    real = move.here.answer

    def unknown(method, path, full, body):
        status, answer = real(method, path, full, body)
        if path == "/api/trees/-":
            answer["usage_media"] = None
        return status, answer

    move.here.answer = unknown
    del move.here.files["m2"]
    move.here.media[3]["checksum"] = move.here.media[4]["checksum"]  # one file, two records
    size = move(start=False).tree_size()
    assert size["media_bytes"] == sum(len(FILES[h]) for h in ("m0", "m1", "m4", "m5"))


def test_file_changed_since_its_checksum_and_file_missing_here(move):
    move.here.files["m1"] = b"edited"
    del move.here.files["m2"]
    result = move().send()
    assert move.there.files["m1"] == b"edited"
    assert [p["handle"] for p in result["media_problems"]] == ["m2"]
    assert "m2" not in move.there.files


def test_rate_limit_and_expired_sign_in(move):
    started = move()
    move.there.fail["/api/media/"] = [(429, {}), (401, {})]
    started.send()
    assert paths(move.there, "/api/token/refresh/")
    assert move.there.files == FILES


def test_failed_media_batch_is_sent_again(move):
    move.there.fail["/api/media/archive/upload/zip"] = [(502, {})]
    move().send()
    assert move.there.files == FILES


def test_media_over_the_limit_stops_the_move(move):
    move.there.fail["/api/media/archive/upload/zip"] = [(405, {"error": {"message": "Not allowed by media quota"}})]
    with pytest.raises(MoveError, match="media quota"):
        move().send()


def test_signup_whose_answer_was_lost_is_picked_up(move):
    move()
    move.state_file.unlink()
    move().send()
    assert move.there.files == FILES


def test_someone_elses_username(move):
    move.there.users["new"] = "their password"
    with pytest.raises(MoveError) as info:
        move()
    assert info.value.code == "username_taken"


def test_not_a_host(move):
    move.there.fail["/hosting/v1/info"] = [(404, {})]
    with pytest.raises(MoveError) as info:
        move(start=False).host_info()
    assert info.value.code == "not_a_host"


@pytest.mark.parametrize("bad", ["http://example.com", "ftp://x.y", "https://", "https://a:b@example.com"])
def test_unsafe_addresses(bad):
    with pytest.raises(MoveError):
        check_address(bad)


def test_addresses():
    assert check_address("example.com/") == "https://example.com"
    assert check_address("http://localhost:5003") == "http://localhost:5003"


def test_count_xml_records(tmp_path):
    path = tmp_path / "t.gramps"
    path.write_bytes(xml(4))
    counts = count_xml_records(str(path))
    assert counts["people"] == 4 and counts["media"] == 6 and counts["events"] == 0
