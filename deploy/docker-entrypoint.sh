#!/bin/sh
set -e

# Use a random Flask secret key if none was supplied via GRAMPSWEB_SECRET_KEY
# (real deployments should set it explicitly, but this keeps a first boot
# without one from breaking, and keeps the generated value stable across
# restarts by persisting it on the /app/secret volume). Adapted from
# gramps-web-api's own docker-entrypoint.sh.
if [ -z "$GRAMPSWEB_SECRET_KEY" ]; then
    if [ ! -s /app/secret/secret ]; then
        mkdir -p /app/secret
        python3 -c "import secrets; print(secrets.token_urlsafe(32))" | tr -d "\n" > /app/secret/secret
    fi
    export GRAMPSWEB_SECRET_KEY="$(cat /app/secret/secret)"
fi

# `depends_on` in docker-compose only waits for the postgres container to
# start, not for postgres itself to accept connections -- wait here instead.
if [ -n "$GRAMPSWEB_POSTGRES_HOST" ]; then
    echo "Waiting for Postgres at $GRAMPSWEB_POSTGRES_HOST:${GRAMPSWEB_POSTGRES_PORT:-5432} ..."
    attempt=0
    until pg_isready -h "$GRAMPSWEB_POSTGRES_HOST" -p "${GRAMPSWEB_POSTGRES_PORT:-5432}" -U "$GRAMPSWEB_POSTGRES_USER" -q; do
        attempt=$((attempt + 1))
        if [ "$attempt" -ge 30 ]; then
            echo "Postgres did not become ready in time" >&2
            exit 1
        fi
        sleep 2
    done
fi

# Migrations and admin seeding only need to happen once. The celery worker
# service shares the same image/entrypoint and the same sqlite USER_DB_URI
# volume as the app service -- running alembic from both containers at once
# on container startup risks "database is locked" on sqlite, so the worker
# sets SKIP_MIGRATE_AND_SEED=1 and lets the app service own this.
if [ -z "$SKIP_MIGRATE_AND_SEED" ]; then
    # Upgrade the user database schema, if required. alembic.ini
    # (script_location = alembic_users) lives at the gramps-web-api source
    # root, which the base image's own Dockerfile (`COPY . /app/src`) puts
    # at /app/src -- matching gramps-web-api's own docker-entrypoint.sh.
    (cd /app/src && python3 -m gramps_webapi user migrate)

    # The first site admin. Optional: with neither variable set, nobody is
    # created here, and the first person to open the site creates the
    # account there instead (the sign-in page offers it while no account
    # exists). Setting both seeds it on first boot instead, for scripted
    # installs. Idempotent: a rerun on container restart hits "User already
    # exists" and is treated as success; any other failure (e.g. DB
    # unreachable) aborts startup.
    if [ -n "$GRAMPSWEB_ADMIN_USER" ] && [ -n "$GRAMPSWEB_ADMIN_PASSWORD" ]; then
        # ROLE_ADMIN = 5 (gramps_webapi.auth.const) -- site admin, not tied
        # to a single tree, required in multi-tree (GRAMPSWEB_TREE=*) mode.
        if ! OUTPUT=$(python3 -m gramps_webapi user add "$GRAMPSWEB_ADMIN_USER" "$GRAMPSWEB_ADMIN_PASSWORD" --role 5 2>&1); then
            case "$OUTPUT" in
                *"already exists"*)
                    ;;
                *)
                    echo "$OUTPUT" >&2
                    exit 1
                    ;;
            esac
        fi
    elif [ -n "$GRAMPSWEB_ADMIN_USER" ] || [ -n "$GRAMPSWEB_ADMIN_PASSWORD" ]; then
        echo "Set both GRAMPSWEB_ADMIN_USER and GRAMPSWEB_ADMIN_PASSWORD, or neither" >&2
        exit 1
    else
        echo "No admin account configured: if none exists yet, open the site to create it."
    fi
fi

# What the app has to know before anyone signs in (app/src/store/
# serverFeatures.ts). Only yes or no, never a setting: everyone can read it.
# A folder that can't be written to (a read-only container) means no to all.
features="${GRAMPSWEB_STATIC_PATH:-/app/static}/server-features.json"
email=false
if [ -n "$GRAMPSWEB_EMAIL_HOST" ] && [ -n "$GRAMPSWEB_DEFAULT_FROM_EMAIL" ]; then
    email=true
fi
# Set by a hosting company whose sign-up service answers at /hosting/v1.
hosting=false
if [ "$GRAMPS_CONNECT_HOSTING" = true ]; then
    hosting=true
fi
(echo "{\"email\": $email, \"hosting\": $hosting}" > "$features") 2>/dev/null ||
    echo "Couldn't write $features: the app won't offer what depends on it" >&2

exec "$@"
