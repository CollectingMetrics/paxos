#!/bin/sh
# Production entrypoint. Runs the compiled server with plain Node.
# MIGRATE_ON_BOOT=true (default): apply pending migrations + create-only seed first. Needed on Render's FREE
# plan, which has no pre-deploy command. Both are no-ops when nothing changed (no bcrypt unless the responder
# account is missing).
# MIGRATE_ON_BOOT=false: a paid Render plan runs `sh scripts/predeploy.sh` as preDeployCommand instead.
set -e
if [ "${MIGRATE_ON_BOOT:-true}" = "true" ]; then
  sh "$(dirname "$0")/predeploy.sh"
fi
exec node dist/server.js
