# syntax=docker/dockerfile:1
#
# Deploy image (deploy/docker-compose.yml and .github/workflows/build-docker.yml
# both build/push this). Layers gramps-connect's frontend onto the official,
# upstream-published gramps-web-api release image (dmstraub/gramps-webapi,
# pushed by .github/workflows/image.yml in gramps-project/gramps-web-api on
# every GitHub release) instead of building gramps-web-api from source --
# mirrors exactly what gramps-project/gramps-web's own Dockerfile does:
# https://github.com/gramps-project/gramps-web/blob/main/Dockerfile
# (`FROM dmstraub/gramps-webapi:latest` + `COPY dist /app/static`).
#
# This replaces the previous from-scratch Dockerfile/Dockerfile.slim pair,
# which built gramps + gramps-web-api from source to control image size and
# work around an editable install's untranslated .mo catalogs. Neither
# problem needs solving here:
#   - SharedPostgreSQL/PostgreSQL/FilterRules/JSON addons and multi-tree
#     support are already present -- gramps-web-base's own Dockerfile.base
#     (the image dmstraub/gramps-webapi builds on) installs those addons.
#   - Translations are already compiled -- gramps-web-api's own Dockerfile
#     installs `gramps[all]` as a normal PyPI wheel (not an editable
#     from-source install), and building a wheel runs build_trans() as a
#     side effect.
#
# Trade-off accepted deliberately: dmstraub/gramps-webapi:latest is built on
# ghcr.io/gramps-project/gramps-web-base (~4.3GB: torch, sentence-transformers,
# opencv, 45 tesseract language packs -- see the removed Dockerfile.slim's
# own comments for the full rationale for avoiding that) and installs the
# `[ai,sentry]` extras unconditionally. There's no official slim variant to
# pull instead, so tracking the upstream image trades image size for not
# hand-maintaining a from-source build of gramps-web-api's own dependencies.

# --- Stage 0: build Pyodide wheels for Gramplets ------------------------
#
# app/scripts/copy-wasm.mjs (run below as `npm ci`'s postinstall) only
# registers gramps-gen-lib/gi/orjson in the built app's
# public/pyodide/pyodide-lock.json when it finds wheels already sitting in
# dist/{gramps-wheel,stub-wheels}/ -- otherwise it silently skips them (see
# its own "best-effort" comment), and every Gramplet calling
# get_object()/get_raw_object()/db.get_*_from_handle() then fails at
# runtime with "No known package with name 'gramps-gen-lib'". This stage
# builds those wheels so Stage 1 below can copy them in before `npm ci`
# runs. Only needs a bare `import gramps` to succeed, so a plain `--no-deps`
# editable install is enough -- gramps-web-api/PyGObject/etc. are not
# needed here.
FROM python:3.13-slim AS gramps-wheels

RUN apt-get update && apt-get install -y --no-install-recommends git && \
    rm -rf /var/lib/apt/lists/*

RUN git clone --depth 1 --branch maintenance/gramps60 \
      https://github.com/gramps-project/gramps /src/gramps && \
    pip install --no-cache-dir -e /src/gramps --no-deps

COPY scripts/build-stub-wheels.py scripts/build-gramps-wheel.py /tmp/
COPY scripts/pyodide-stubs /tmp/pyodide-stubs
RUN python /tmp/build-stub-wheels.py --out /dist/stub-wheels && \
    python /tmp/build-gramps-wheel.py --out /dist/gramps-wheel --stub-wheels-dir /dist/stub-wheels

# --- Stage 1: build the frontend ---------------------------------------
FROM node:20-slim AS frontend-build

WORKDIR /src

COPY package.json package-lock.json ./
COPY packages ./packages
COPY app ./app
COPY --from=gramps-wheels /dist ./dist

# Frontend and API are served from the same origin in this image (see the
# static-file COPY below), so VITE_API_BASE must stay empty -- app/src/
# config.ts already falls back to "" when unset, but we set it explicitly
# to document the intent.
ENV VITE_API_BASE=""

RUN npm ci
RUN npm run build -w app

# --- Optional: an unreleased gramps-web-api commit -----------------------
#
# deploy/gramps-web-api-ref can name a gramps-web-api commit to ship before
# it is in a release (see that file). This stage fetches it, or leaves
# /src/gramps-web-api empty when the file names none, and the stage below
# installs it over the base image's own copy.
FROM python:3.13-slim AS gramps-web-api-override

RUN apt-get update && apt-get install -y --no-install-recommends git && \
    rm -rf /var/lib/apt/lists/*

COPY deploy/gramps-web-api-ref /tmp/gramps-web-api-ref
RUN mkdir -p /src/gramps-web-api && \
    override=$(sed 's/#.*//' /tmp/gramps-web-api-ref | tr -d '[:space:]') && \
    if [ -n "$override" ]; then \
      echo "Using gramps-web-api commit $override, not the base image's release" && \
      git -C /src/gramps-web-api init --quiet && \
      git -C /src/gramps-web-api fetch --depth 1 \
        https://github.com/gramps-project/gramps-web-api "$override" && \
      git -C /src/gramps-web-api checkout --quiet FETCH_HEAD && \
      rm -rf /src/gramps-web-api/.git; \
    fi

# --- Stage 2: layer the frontend onto the official backend image --------
FROM dmstraub/gramps-webapi:latest

# The override above, if any, installed the way the base image's own
# Dockerfile installs a release (`COPY . /app/src` and
# `pip install /app/src[ai,sentry]`): /app/src is replaced too, since the
# entrypoint runs alembic migrations from there. --force-reinstall --no-deps
# first, because the commit usually has the same version number as the
# release already installed; the second install adds or upgrades whatever
# dependencies the commit needs.
COPY --from=gramps-web-api-override /src/gramps-web-api /tmp/gramps-web-api
RUN if [ -f /tmp/gramps-web-api/pyproject.toml ]; then \
      rm -rf /app/src && mv /tmp/gramps-web-api /app/src && \
      pip install --no-cache-dir --force-reinstall --no-deps /app/src && \
      pip install --no-cache-dir "/app/src[ai,sentry]"; \
    else \
      rm -rf /tmp/gramps-web-api; \
    fi

# dmstraub/gramps-webapi:latest pins whatever gramps-object-query-language
# release existed when *that* image was last published upstream, which can
# lag behind PyPI -- force at least this version regardless of what the
# base image shipped. Bump the version here when a newer GOQL release is
# needed (see .github/workflows/build-standalone.yml and
# deploy/Dockerfile.slim for the same pin on the other builds).
RUN pip install --no-cache-dir "gramps-object-query-language>=0.5.27"

COPY --from=frontend-build /src/app/dist /app/static

# deploy/docker-entrypoint.sh is gramps-web-api's own docker-entrypoint.sh
# (baked into the base image) plus: waiting for Postgres to actually accept
# connections (not just for its container to start), skipping migrate/seed
# on the worker service to avoid a concurrent-alembic race, and seeding the
# site admin from GRAMPSWEB_ADMIN_USER/PASSWORD when both are set (otherwise
# the first visitor creates it). It runs its migrate step
# from /app/src, matching where the base image's own Dockerfile (`COPY . /app/src`)
# puts the gramps-web-api checkout that alembic.ini lives at the root of.
COPY deploy/docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh
ENTRYPOINT ["/docker-entrypoint.sh"]
# JSON-array form (not shell-form) so Docker doesn't itself wrap this in an
# extra `/bin/sh -c`; the inner `exec` still lets gunicorn replace that shell
# as PID 1 so it receives signals directly, while `sh -c` is kept only to
# expand the GUNICORN_* env-var defaults, which JSON-array CMD can't do.
# --preload loads the app once before forking the workers, so they share
# its memory -- the base image's own CMD has it since gramps-web-api 3.25.0
# (#1126), but this CMD replaces that one, so it's repeated here.
CMD ["sh", "-c", "exec gunicorn -w ${GUNICORN_NUM_WORKERS:-4} -b 0.0.0.0:5000 gramps_webapi.wsgi:app --timeout ${GUNICORN_TIMEOUT:-120} --limit-request-line 8190 --preload"]
