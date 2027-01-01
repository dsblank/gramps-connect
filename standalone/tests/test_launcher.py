"""Tests for launcher.py's AVIF-to-JPEG transcoding hook.

Ubuntu's stock WebKitGTK sends "image/avif" in its Accept header but can't
actually decode the bytes it asked for (see install_avif_transcoder's
docstring in launcher.py), so gramps-web-api's AVIF thumbnails render blank
in the standalone app's native window. These tests exercise the
after_request hook directly against a throwaway Flask app and real
AVIF-encoded bytes -- no webview, gramps-web-api, or display required.
"""

import io
import mimetypes
import socket
import sys
import threading

import pytest
from flask import Flask, Response
from PIL import Image

import launcher
from launcher import check_port_available, email_config_from_env, install_avif_transcoder, parse_args


def _avif_bytes(mode="RGB", color=(255, 0, 0), size=(8, 8)):
    img = Image.new(mode, size, color)
    buf = io.BytesIO()
    img.save(buf, format="AVIF")
    return buf.getvalue()


def _png_bytes():
    img = Image.new("RGB", (4, 4), (0, 0, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture
def app():
    flask_app = Flask(__name__)
    install_avif_transcoder(flask_app)

    @flask_app.route("/avif")
    def avif_route():
        return Response(
            _avif_bytes(),
            mimetype="image/avif",
            headers={"ETag": '"abc123"'},
        )

    @flask_app.route("/avif-no-etag")
    def avif_no_etag_route():
        return Response(_avif_bytes(), mimetype="image/avif")

    @flask_app.route("/avif-rgba")
    def avif_rgba_route():
        return Response(
            _avif_bytes(mode="RGBA", color=(0, 255, 0, 128)),
            mimetype="image/avif",
        )

    @flask_app.route("/avif-404")
    def avif_404_route():
        # Bytes here are deliberately not valid AVIF: if the hook ever
        # stopped checking status_code first, decoding this would raise
        # and fail the test instead of silently passing.
        return Response(b"not an image", mimetype="image/avif", status=404)

    @flask_app.route("/png")
    def png_route():
        return Response(_png_bytes(), mimetype="image/png")

    return flask_app


def test_avif_response_transcoded_to_jpeg(app):
    resp = app.test_client().get("/avif")

    assert resp.status_code == 200
    assert resp.mimetype == "image/jpeg"
    img = Image.open(io.BytesIO(resp.data))
    assert img.format == "JPEG"
    assert img.size == (8, 8)


def test_etag_gets_jpeg_suffix(app):
    resp = app.test_client().get("/avif")

    assert resp.headers["ETag"] == '"abc123-jpeg"'


def test_missing_etag_does_not_crash(app):
    resp = app.test_client().get("/avif-no-etag")

    assert resp.status_code == 200
    assert resp.mimetype == "image/jpeg"
    assert "ETag" not in resp.headers


def test_rgba_avif_flattened_to_opaque_rgb(app):
    resp = app.test_client().get("/avif-rgba")

    img = Image.open(io.BytesIO(resp.data))
    assert img.mode == "RGB"
    # JPEG has no alpha channel -- the green pixel's 50%-alpha should have
    # been blended onto the white background the hook composites onto, not
    # silently dropped to black or left fully green.
    r, g, b = img.getpixel((0, 0))
    assert g > r and g > b
    assert r > 64  # some white bled through, i.e. it was actually composited


def test_non_avif_response_is_untouched(app):
    resp = app.test_client().get("/png")

    assert resp.mimetype == "image/png"
    assert resp.data == _png_bytes()


def test_non_200_avif_response_is_untouched(app):
    resp = app.test_client().get("/avif-404")

    assert resp.status_code == 404
    assert resp.mimetype == "image/avif"
    assert resp.data == b"not an image"


def test_email_config_from_env_empty_by_default(monkeypatch):
    for key in (
        "GRAMPSWEB_EMAIL_HOST",
        "GRAMPSWEB_EMAIL_PORT",
        "GRAMPSWEB_EMAIL_HOST_USER",
        "GRAMPSWEB_EMAIL_HOST_PASSWORD",
        "GRAMPSWEB_DEFAULT_FROM_EMAIL",
        "GRAMPSWEB_EMAIL_USE_TLS",
        "GRAMPSWEB_EMAIL_USE_SSL",
        "GRAMPSWEB_EMAIL_USE_STARTTLS",
    ):
        monkeypatch.delenv(key, raising=False)

    assert email_config_from_env() == {}


def test_email_config_from_env_reads_str_and_bool_keys(monkeypatch):
    monkeypatch.setenv("GRAMPSWEB_EMAIL_HOST", "smtp.example.com")
    monkeypatch.setenv("GRAMPSWEB_EMAIL_PORT", "587")
    monkeypatch.setenv("GRAMPSWEB_EMAIL_HOST_USER", "tester@example.com")
    monkeypatch.setenv("GRAMPSWEB_EMAIL_HOST_PASSWORD", "hunter2")
    monkeypatch.setenv("GRAMPSWEB_DEFAULT_FROM_EMAIL", "noreply@example.com")
    monkeypatch.setenv("GRAMPSWEB_EMAIL_USE_TLS", "False")
    monkeypatch.setenv("GRAMPSWEB_EMAIL_USE_STARTTLS", "true")

    assert email_config_from_env() == {
        "EMAIL_HOST": "smtp.example.com",
        "EMAIL_PORT": "587",
        "EMAIL_HOST_USER": "tester@example.com",
        "EMAIL_HOST_PASSWORD": "hunter2",
        "DEFAULT_FROM_EMAIL": "noreply@example.com",
        "EMAIL_USE_TLS": False,
        "EMAIL_USE_STARTTLS": True,
    }


def test_parse_args_browser_false_by_default():
    assert parse_args([]).browser is False


def test_parse_args_browser_flag():
    assert parse_args(["--browser"]).browser is True


def test_check_port_available_passes_when_port_is_free(monkeypatch):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind((launcher.HOST, 0))
        free_port = probe.getsockname()[1]

    monkeypatch.setattr(launcher, "PORT", free_port)
    check_port_available()


def test_check_port_available_raises_when_port_is_taken(monkeypatch):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as holder:
        holder.bind((launcher.HOST, 0))
        holder.listen(1)
        taken_port = holder.getsockname()[1]

        monkeypatch.setattr(launcher, "PORT", taken_port)
        with pytest.raises(RuntimeError, match="already running in this one") as raised:
            check_port_available()
        message = str(raised.value)
        assert f"--port {taken_port + 1}" in message
        assert "Address already in use" not in message
        assert launcher.HOST not in message


@pytest.mark.skipif(sys.platform == "win32", reason="Windows doesn't keep closed connections bound")
def test_check_port_available_after_server_closed_with_open_connection(monkeypatch):
    # Issue #211: the server stops (Control+C) while the browser still
    # holds a connection, so the server's side of it lingers in FIN-WAIT
    # for about a minute; the port must count as free again right away.
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind((launcher.HOST, 0))
    server.listen(1)
    port = server.getsockname()[1]
    browser = socket.create_connection((launcher.HOST, port))
    accepted, _ = server.accept()
    accepted.close()
    server.close()
    try:
        if sys.platform.startswith("linux"):
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as plain:
                with pytest.raises(OSError):
                    plain.bind((launcher.HOST, port))  # what the check used to do

        monkeypatch.setattr(launcher, "PORT", port)
        check_port_available()
    finally:
        browser.close()


def test_parse_args_host_and_port_defaults():
    args = parse_args([])
    assert (args.host, args.port) == ("127.0.0.1", 5050)


def test_parse_args_host_and_port_flags():
    args = parse_args(["--host", "0.0.0.0", "--port", "8080"])
    assert (args.host, args.port) == ("0.0.0.0", 8080)


@pytest.mark.parametrize("bad", ["0", "70000", "abc"])
def test_parse_args_rejects_bad_port(bad):
    with pytest.raises(SystemExit):
        parse_args(["--port", bad])


@pytest.mark.parametrize(
    "host, expected",
    [
        ("127.0.0.1", "http://127.0.0.1:8080"),
        ("0.0.0.0", "http://127.0.0.1:8080"),
        ("::", "http://[::1]:8080"),
        ("192.168.1.5", "http://192.168.1.5:8080"),
    ],
)
def test_local_url_never_points_at_a_wildcard(monkeypatch, host, expected):
    monkeypatch.setattr(launcher, "HOST", host)
    monkeypatch.setattr(launcher, "PORT", 8080)
    assert launcher.local_url() == expected


def test_check_port_available_on_wildcard_host(monkeypatch):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("0.0.0.0", 0))
        free_port = probe.getsockname()[1]

    monkeypatch.setattr(launcher, "HOST", "0.0.0.0")
    monkeypatch.setattr(launcher, "PORT", free_port)
    check_port_available()


# --- secret key and CORS ---------------------------------------------------


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("GRAMPS_CONNECT_DESKTOP_DIR", str(tmp_path))
    return tmp_path


def test_secret_key_is_made_once_and_kept(data_dir):
    first = launcher.secret_key()
    assert len(first) >= 40
    assert (data_dir / launcher.SECRET_FILE).read_text() == first
    assert launcher.secret_key() == first


@pytest.mark.skipif(sys.platform.startswith("win"), reason="POSIX file modes")
def test_secret_key_file_is_private(data_dir):
    launcher.secret_key()
    mode = (data_dir / launcher.SECRET_FILE).stat().st_mode & 0o777
    assert mode == 0o600


def test_secret_key_differs_between_installs(tmp_path, monkeypatch):
    keys = set()
    for name in ("a", "b"):
        (tmp_path / name).mkdir()
        monkeypatch.setenv("GRAMPS_CONNECT_DESKTOP_DIR", str(tmp_path / name))
        keys.add(launcher.secret_key())
    assert len(keys) == 2


def test_empty_secret_file_is_replaced(data_dir):
    (data_dir / launcher.SECRET_FILE).write_text("")
    assert launcher.secret_key()


def test_build_config_uses_own_secret_and_no_cors(data_dir):
    config = launcher.build_config()
    assert config["SECRET_KEY"] == (data_dir / launcher.SECRET_FILE).read_text()
    assert not config.get("CORS_ORIGINS")


# --- Host header check (DNS rebinding) --------------------------------------

NAMES = {"localhost", "mybox", "mybox.local", "genealogy.home"}


@pytest.mark.parametrize(
    "host",
    [
        "127.0.0.1:5050",
        "127.0.0.1",
        "[::1]:5050",
        "192.168.1.20:5050",
        "[fe80::1]:5050",
        "localhost:5050",
        "LOCALHOST:5050",
        "localhost.:5050",
        "app.localhost:5050",
        "mybox:5050",
        "mybox.local:5050",
        "genealogy.home:5050",
    ],
)
def test_host_allowed(host):
    assert launcher.host_is_allowed(host, NAMES)


@pytest.mark.parametrize(
    "host",
    [
        "attacker.example:5050",
        "attacker.example",
        "localhost.attacker.example:5050",
        "127.0.0.1.attacker.example:5050",
        "mybox.attacker.example",
        "",
        ":5050",
    ],
)
def test_host_refused(host):
    assert not launcher.host_is_allowed(host, NAMES)


def test_allowed_host_names_includes_own_and_extra(monkeypatch):
    monkeypatch.setattr(launcher.socket, "gethostname", lambda: "MyBox")
    monkeypatch.setattr(launcher.socket, "getfqdn", lambda: "mybox.lan")
    names = launcher.allowed_host_names(["Genealogy.Home."])
    assert {"localhost", "mybox", "mybox.local", "mybox.lan", "genealogy.home"} <= names


def test_parse_args_allow_host_repeats():
    assert parse_args(["--allow-host", "a.home", "--allow-host", "b.home"]).allow_host == ["a.home", "b.home"]
    assert parse_args([]).allow_host == []


def test_install_host_check_refuses_rebound_name():
    flask_app = Flask(__name__)

    @flask_app.route("/api/token/", methods=["POST"])
    def token():
        return {"access_token": "t"}

    launcher.install_host_check(flask_app, NAMES)
    client = flask_app.test_client()
    ok = client.post("/api/token/", headers={"Host": "127.0.0.1:5050"})
    assert ok.status_code == 200
    bad = client.post("/api/token/", headers={"Host": "attacker.example:5050"})
    assert bad.status_code == 400
    assert "attacker.example" in bad.get_data(as_text=True)
    assert "access_token" not in bad.get_data(as_text=True)


# --- startup warnings ------------------------------------------------------


def test_build_config_keeps_rate_limits_in_memory(data_dir):
    assert launcher.build_config()["RATELIMIT_STORAGE_URI"] == "memory://"


def test_libintl_warning_is_hidden_and_others_are_not(caplog):
    log = launcher.logging.getLogger(".gramps.gen.utils.win32locale")
    with caplog.at_level("WARNING"):
        log.warning("Localization library libintl not on %PATH%, localization will be incomplete")
        log.warning("something else")
    assert [r.getMessage() for r in caplog.records] == ["something else"]


def test_waitress_queue_warning_is_hidden():
    assert not launcher.logging.getLogger("waitress.queue").isEnabledFor(launcher.logging.WARNING)


@pytest.mark.parametrize("host", ["127.0.0.1", ""])
def test_make_server_serves_one_request_at_a_time(monkeypatch, host):
    import urllib.request
    from threading import Thread

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        free_port = sock.getsockname()[1]
    monkeypatch.setattr(launcher, "HOST", host)
    monkeypatch.setattr(launcher, "PORT", free_port)

    def app(environ, start_response):
        start_response("200 OK", [("Content-Type", "text/plain")])
        return [b"hello"]

    server = launcher.make_server(app)
    try:
        assert server.adj.threads == 1
        assert server.adj.max_request_body_size == launcher.MAX_UPLOAD_BYTES
        Thread(target=server.run, daemon=True).start()
        with urllib.request.urlopen(f"http://127.0.0.1:{free_port}/") as response:
            assert response.read() == b"hello"
    finally:
        server.close()


@pytest.mark.parametrize("ext", sorted(launcher.SCRIPT_MIME_TYPES))
def test_script_mime_types_override_registry(monkeypatch, ext):
    # Simulate a Windows registry entry that maps the extension to a type
    # browsers won't run as a script (issue #198). monkeypatch restores
    # mimetypes' tables afterwards.
    db = mimetypes.MimeTypes()
    monkeypatch.setattr(mimetypes, "_db", db)
    monkeypatch.setattr(mimetypes, "types_map", db.types_map[True])
    mimetypes.add_type("text/plain", ext)
    assert mimetypes.guess_type("file" + ext)[0] == "text/plain"

    launcher.fix_script_mime_types()

    assert mimetypes.guess_type("file" + ext)[0] == launcher.SCRIPT_MIME_TYPES[ext]


def test_gramps_startup_locale_is_english_and_languages_get_their_own(tmp_path):
    """On a German Windows, Gramps' startup locale took the code "de" with
    the English catalog (gramps_webapi sets LANGUAGE=en), and Gramps hands
    that locale back for GrampsLocale(lang="de"), so the server translated
    every Gramps word into "German" as English. The launcher creates the
    startup locale as US English instead. Run in a fresh process: Gramps
    creates its startup locale once, at first import."""
    import os
    import subprocess
    import textwrap

    script = textwrap.dedent(
        """
        import os
        import launcher
        launcher.start_gramps_locale_in_english()
        assert os.environ["LANG"] == "de_DE.UTF-8", os.environ["LANG"]
        assert os.environ["LANGUAGE"] == "de", os.environ["LANGUAGE"]
        from gramps.gen.const import GRAMPS_LOCALE
        from gramps.gen.utils.grampslocale import GrampsLocale
        assert GRAMPS_LOCALE.lang.startswith("en"), GRAMPS_LOCALE.lang
        german = GrampsLocale(lang="de")
        assert german is not GRAMPS_LOCALE
        print(german.translation.sgettext("Cancel"))
        """
    )
    env = {**os.environ, "LANG": "de_DE.UTF-8", "LANGUAGE": "de", "GRAMPSHOME": str(tmp_path)}
    env.pop("LC_ALL", None)
    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        env=env, capture_output=True, text=True, check=False,
    )
    assert result.returncode == 0, result.stderr
    out = result.stdout.strip().splitlines()[-1]
    # Without compiled catalogs (a checkout that hasn't run
    # compile-gramps-translations.py) Gramps has no German to give.
    assert out in ("Abbrechen", "Cancel")


class _FakeThread:
    """Stands in for the server thread: records each join() call's timeout."""

    def __init__(self, alive_for=0, interrupt_on=None):
        self.alive_for = alive_for
        self.interrupt_on = interrupt_on
        self.timeouts = []

    def is_alive(self):
        return len(self.timeouts) < self.alive_for

    def join(self, timeout=None):
        self.timeouts.append(timeout)
        if self.interrupt_on is not None and len(self.timeouts) == self.interrupt_on:
            raise KeyboardInterrupt


def test_wait_for_shutdown_joins_in_short_steps():
    # A join with no timeout can't be interrupted by Ctrl+C on Windows (#288).
    thread = _FakeThread(alive_for=3)
    launcher.wait_for_shutdown(thread, threading.Event())
    assert thread.timeouts == [launcher.SHUTDOWN_POLL_SECONDS] * 3


def test_wait_for_shutdown_exits_quietly_on_ctrl_c(capsys):
    thread = _FakeThread(alive_for=10, interrupt_on=2)
    launcher.wait_for_shutdown(thread, threading.Event())
    assert len(thread.timeouts) == 2
    assert "Shutting down" in capsys.readouterr().out


def test_waiting_ends_when_a_newer_version_was_started(capsys):
    stop = threading.Event()
    stop.set()
    launcher.wait_for_shutdown(threading.current_thread(), stop)
    assert "this one stops" in capsys.readouterr().out
