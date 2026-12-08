#!/bin/sh
# Writes deploy/loadtest/.env (gitignored) with throwaway credentials for the
# load-test stack, unless it already exists. Nothing here is a real secret:
# the stack only listens on 127.0.0.1 and holds generated test data.
set -e
cd "$(dirname "$0")"
if [ -f .env ]; then
  echo ".env already exists, leaving it alone"
  exit 0
fi
rand() { head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9'; }
cat > .env <<EOF
POSTGRES_USER=loadtest
POSTGRES_PASSWORD=$(rand)
POSTGRES_DB=gramps
GRAMPSWEB_ADMIN_USER=loadtest-admin
GRAMPSWEB_ADMIN_PASSWORD=$(rand)
GRAMPSWEB_SECRET_KEY=$(rand)$(rand)
PUBLIC_URL=http://127.0.0.1:5100
GUNICORN_NUM_WORKERS=9
LOADTEST_CPUS=0-3
EOF
echo "wrote $(pwd)/.env"
