#!/usr/bin/env bash
set -euo pipefail

# Kill any lingering watchers from prior sessions
pkill -f "fswatch.*oci-ducc" 2>/dev/null || true

npx vite build --watch &
VITE_PID=$!
trap 'kill $VITE_PID 2>/dev/null || true' EXIT

SYNC_EXCLUDES=(
  --exclude='.git'
  --exclude='node_modules'
  --exclude='.venv'
  --exclude='data'
  --exclude='.env'
  --exclude='docker-compose.yml'
  --exclude='*.sql'
  --exclude='backups'
  --exclude='.vscode'
)

rsync -az --delete "${SYNC_EXCLUDES[@]}" ./ oci-ducc:/home/opc/ducc/ && echo "[$(date +%H:%M:%S)] Initial sync complete"

while true; do
  # Block until at least one relevant file changes, then exit cleanly (-1)
  fswatch -1 -r \
    --exclude='\.git' \
    --exclude='node_modules' \
    --exclude='\.venv' \
    --exclude='data' \
    --exclude='\.env' \
    --exclude='docker-compose\.yml' \
    --exclude='\.sql$' \
    --exclude='\.vscode' \
    . >/dev/null

  # Wait 1s so Vite finishes writing all dist/assets chunks before syncing
  sleep 1
  rsync -az --delete "${SYNC_EXCLUDES[@]}" ./ oci-ducc:/home/opc/ducc/ && echo "[$(date +%H:%M:%S)] Synced to OCI"
done
