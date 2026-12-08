#!/bin/sh
# Starts deploy/Dockerfile.tiny-host's two processes: the Celery worker for
# background jobs, and the web server.
#
# The worker is restarted here if it ever exits; a job it had queued but
# not started stays on disk and runs once it is back. The container itself
# lives as long as the web server, so Docker's restart policy covers that.
#
# Worker: one job at a time (CELERY_CONCURRENCY), each in a fresh process
# so memory goes back down afterwards. --beat runs Celery's daily cleanup
# of finished-job results.
#
# Web server: one process with threads (GUNICORN_THREADS). One process
# keeps memory low, and rate limits counted in memory stay accurate.
# GUNICORN_BIND sets the address and port it listens on; a host that runs
# the container on its own network (docker run --network host, so the app
# can reach a mail server on the host's localhost) sets it to something
# like 127.0.0.1:5000.
(
    while true; do
        celery -A gramps_webapi.celery worker \
            --loglevel=INFO \
            --concurrency="${CELERY_CONCURRENCY:-1}" \
            --max-tasks-per-child=1 \
            --beat --schedule=/data/celery/beat-schedule
        echo "Background worker exited ($?); restarting in 2 s" >&2
        sleep 2
    done
) &

exec gunicorn gramps_webapi.wsgi:app \
    -w "${GUNICORN_NUM_WORKERS:-1}" \
    --threads "${GUNICORN_THREADS:-8}" \
    -b "${GUNICORN_BIND:-0.0.0.0:5000}" \
    --timeout "${GUNICORN_TIMEOUT:-600}" \
    --limit-request-line 8190
