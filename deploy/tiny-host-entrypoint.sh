#!/bin/sh
# Entrypoint for deploy/Dockerfile.tiny-host.
#
# Started as root: creates the folders in /data, hands /data to the app
# user (PUID/PGID, default 1000), then runs itself again as that user.
# Started as another user (e.g. `docker run --user`), it skips that step.
# Then switches the user and search databases to WAL and hands over to
# the shared deploy/docker-entrypoint.sh (secret key, user database
# migration, first admin account).
set -e

DIRS="/data/trees /data/users /data/media /data/search /data/secret
      /data/cache/thumbnails /data/cache/requests /data/cache/persistent
      /data/cache/reports /data/cache/exports
      /data/celery/queue /data/celery/control /data/celery/results"

if [ "$(id -u)" = 0 ]; then
    PUID="${PUID:-1000}"
    PGID="${PGID:-1000}"
    # shellcheck disable=SC2086
    mkdir -p $DIRS
    # Only walks the whole volume when an owner is wrong: on first start, on
    # a folder Docker created as root, or after PUID/PGID changed. Checks the
    # folders just made too, not only /data: when /data already belongs to
    # the app user (Umbrel and other platforms create it that way, as does
    # anyone bind-mounting a folder of their own), mkdir above has just
    # created its subfolders as root. Two levels covers every folder in DIRS
    # without reading through a large media folder on every start.
    if [ -n "$(find /data -maxdepth 2 \( ! -user "$PUID" -o ! -group "$PGID" \) -print -quit)" ]; then
        echo "Giving /data to $PUID:$PGID"
        chown -R "$PUID:$PGID" /data
    fi
    chown -R "$PUID:$PGID" "$GRAMPSHOME"
    HOME="$GRAMPSHOME" exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups "$0" "$@"
fi

# shellcheck disable=SC2086
mkdir -p $DIRS

# Gramps trees get WAL from GRAMPS_DATABASE_CONFIG. The user database and
# the search index are opened by gramps-web-api itself, so set it on those
# files here. WAL is stored in the file, so this only changes anything the
# first time; a file that doesn't exist yet is created empty, in WAL mode.
python3 - <<'EOF'
import sqlite3

for path in ("/data/users/users.sqlite", "/data/search/search_index.db"):
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.close()
EOF

exec /docker-entrypoint.sh "$@"
