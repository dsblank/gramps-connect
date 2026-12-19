"""Tests for the desktop's first account: no built-in login on a new
install, the account created in the window gets the desktop tree, and the
warning for installs that still have the old built-in admin password."""

import os

import pytest

import launcher

TREE = "11111111-2222-3333-4444-555555555555"


@pytest.fixture
def app(tmp_path):
    from gramps.gen.config import config as gramps_config
    from gramps_webapi.app import create_app
    from gramps_webapi.auth import user_db

    def path(*parts):
        return os.path.join(tmp_path, *parts)

    old = gramps_config.get("database.path")
    os.makedirs(path("grampsdb"))
    gramps_config.set("database.path", path("grampsdb"))
    app = create_app(
        config={
            "TESTING": True,
            "RATELIMIT_ENABLED": False,
            "SECRET_KEY": "x" * 40,
            "TREE": "*",
            "MEDIA_PREFIX_TREE": True,
            "MEDIA_BASE_DIR": path("media"),
            "USER_DB_URI": f"sqlite:///{path('users.sqlite')}",
            "SEARCH_INDEX_DB_URI": f"sqlite:///{path('search.sqlite')}",
            "REPORT_DIR": path("reports"),
            "EXPORT_DIR": path("exports"),
        },
        config_from_env=False,
    )
    with app.app_context():
        user_db.create_all()
    launcher.install_first_account_tree(app, TREE)
    yield app
    gramps_config.set("database.path", old)


def _user(app, name):
    from gramps_webapi.auth import User, user_db

    with app.app_context():
        user = user_db.session.query(User).filter_by(name=name).one()
        return user.role, user.tree


def _create_first_account(client, name, email="me@example.invalid"):
    res = client.post("/api/token/create_owner/", json={})
    assert res.status_code == 201
    token = res.json["access_token"]
    return client.post(
        f"/api/users/{name}/create_owner/",
        json={"email": email, "full_name": "Me", "password": "a long password"},
        headers={"Authorization": f"Bearer {token}"},
    )


def test_new_install_has_no_accounts(app):
    assert launcher.count_accounts(app) == 0
    assert not launcher.has_default_admin_password(app)


def test_first_account_is_site_admin_of_the_desktop_tree(app):
    from gramps_webapi.auth.const import ROLE_ADMIN

    client = app.test_client()
    assert _create_first_account(client, "me").status_code == 201
    assert _user(app, "me") == (ROLE_ADMIN, TREE)
    assert launcher.count_accounts(app) == 1
    # The setup is only offered while no account exists.
    assert client.post("/api/token/create_owner/", json={}).status_code == 405


def test_first_account_needs_no_email(app):
    # The desktop form leaves the email out and sends "".
    from gramps_webapi.auth.const import ROLE_ADMIN

    assert _create_first_account(app.test_client(), "me", email="").status_code == 201
    assert _user(app, "me") == (ROLE_ADMIN, TREE)


def test_other_accounts_keep_their_tree(app):
    from gramps_webapi.auth import add_user
    from gramps_webapi.auth.const import ROLE_ADMIN

    with app.app_context():
        add_user(name="elsewhere", password="pw", role=ROLE_ADMIN)
    # Not created through the first-account endpoint, so left as it is.
    assert _user(app, "elsewhere") == (ROLE_ADMIN, None)


def test_warns_while_the_old_admin_password_is_unchanged(app):
    from gramps_webapi.auth import add_user, modify_user
    from gramps_webapi.auth.const import ROLE_ADMIN

    with app.app_context():
        add_user(name="admin", password="admin", role=ROLE_ADMIN, tree=TREE)
    assert launcher.has_default_admin_password(app)
    with app.app_context():
        modify_user(name="admin", password="something else")
    assert not launcher.has_default_admin_password(app)


def test_a_new_tree_counts_zero_people(app):
    from gramps_webapi.auth import get_tree_usage

    with app.app_context():
        tree_id = launcher.find_or_create_tree()
        launcher.record_people_count(tree_id)
        assert get_tree_usage(tree_id)["usage_people"] == 0


def test_a_recorded_people_count_is_kept(app):
    from gramps_webapi.auth import get_tree_usage, set_tree_usage

    with app.app_context():
        tree_id = launcher.find_or_create_tree()
        set_tree_usage(tree_id, usage_people=7)
        launcher.record_people_count(tree_id)
        assert get_tree_usage(tree_id)["usage_people"] == 7
