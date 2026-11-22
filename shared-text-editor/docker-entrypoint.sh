#!/usr/bin/env sh
# Purpose: prepare data directories, then run the app as a non-root user.
# Bottom line: as root we fix ownership of /app/data, then drop to the node user.
set -e

if [ "$(id -u)" = "0" ]; then
  mkdir -p /app/data/user/uploads /app/data/user/rooms /app/data/app/avatars /app/data/app/logs /app/data/certs
  chown -R node:node /app/data
  exec gosu node "$@"
fi

exec "$@"
