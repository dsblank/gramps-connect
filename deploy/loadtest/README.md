# Capacity load test

Answers "how many customers fit on one server?" for a hosted, multi-tree
gramps-connect deployment. It runs a copy of `deploy/docker-compose.yml`
**locally**, shaped like one production box (4 vCPU / ~8 GB by default),
fills it with customer trees, and drives it with simulated browser tabs that
send gramps-connect's real request mix. Never point it at a live server.

## What's here

| File | Purpose |
|---|---|
| `docker-compose.loadtest.yml` | Overlay: pins app/worker/postgres/redis to the same `LOADTEST_CPUS` cores, caps memory, publishes gunicorn on `127.0.0.1:5100` (no Caddy). |
| `init-env.sh` | Writes `.env` with throwaway credentials (gitignored). |
| `seed.py` | Creates trees + Owners the way a signup would, imports a file into each, writes `trees.json` (gitignored). |
| `dump-views.ts` → `views.json` | The exact list-view request bodies from `app/src/store/views.ts`. Re-run after view changes. |
| `locustfile.py` | The `Researcher` and `IdleTab` scenarios (see its docstring). |

## Run it

From the repo root:

```sh
# 1. Tools (once)
python3 -m venv deploy/loadtest/venv
deploy/loadtest/venv/bin/pip install locust

# 2. Stack: its own project name, so its volumes are separate from any other
sh deploy/loadtest/init-env.sh
alias lt='docker-compose -p gc-loadtest -f deploy/docker-compose.yml -f deploy/loadtest/docker-compose.loadtest.yml --env-file deploy/loadtest/.env'
lt up -d app worker postgres redis

# 3. Trees (imports are serial per worker; scale workers to seed faster)
lt up -d --scale worker=4 worker
deploy/loadtest/venv/bin/python deploy/loadtest/seed.py --parallel 4 \
  --file ../example/example.gramps:40
lt up -d --scale worker=1 worker

# 4. Load, on the cores the stack isn't pinned to
npx vite-node --root app deploy/loadtest/dump-views.ts   # if views.ts changed
mkdir -p deploy/loadtest/results
taskset -c 4-21 deploy/loadtest/venv/bin/locust -f deploy/loadtest/locustfile.py \
  --host http://127.0.0.1:5100 --headless \
  --users 100 --spawn-rate 2 --run-time 10m \
  --csv deploy/loadtest/results/u100 --html deploy/loadtest/results/u100.html
```

Watch the server side while it runs: `docker stats` (CPU should top out
near 400% across the pinned containers when saturated).

To tear down: `lt down -v` (removes the test volumes; only this project's).

## Finding the limit

Step `--users` up across runs (e.g. 50, 100, 200, 400) and note where it
breaks: p95 of `/api/people/<h> [detail]` (the click-a-person latency)
climbing past ~1 s, or failures appearing. The last good step is the number
of **simultaneous open tabs** one box handles at that mix.

Converting tabs to customers is a business assumption, not something the
test measures: if ~5% of customers have the app open at the busiest hour,
customers per box ≈ good-step tabs / 0.05.

Levers worth comparing between runs: `GUNICORN_NUM_WORKERS` and
`LOADTEST_CPUS` in `.env`; the tab mix
(`LOADTEST_RESEARCHER_WEIGHT` / `LOADTEST_IDLE_WEIGHT`); `LOADTEST_COLD_VIEW`
(0 = everyone has a warm browser cache, 1 = everyone downloads every view);
tree sizes (seed a few large trees alongside small ones).

## Limits of the model

- The request mix comes from reading the app code, not from a recorded
  session, so it is an approximation of real use.
- Background jobs (imports, exports, reports) aren't simulated. They run
  on the Celery worker one at a time, and that queue, not web capacity,
  is the likely first complaint at scale.
- All tabs on a tree share one login (`/api/token/` allows 1/second per IP).
- Postgres runs with stock settings, like the live deployment.
