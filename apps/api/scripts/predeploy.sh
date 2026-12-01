#!/bin/sh
# Render preDeployCommand (paid plans) or start.sh on the free plan: migrations, then the create-only seed.
set -e
cd "$(dirname "$0")/.."
node_modules/.bin/prisma migrate deploy
node dist/seed.js
