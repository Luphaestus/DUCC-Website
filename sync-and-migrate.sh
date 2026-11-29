#!/usr/bin/env bash
set -euo pipefail

# --- Configuration ---
REMOTE_HOST="root@100.75.198.5"
SSH_KEY="$HOME/.ssh/id_ed25519"
REMOTE_DB="CanoeWebsite"

LOCAL_HOST="127.0.0.1"
LOCAL_PORT="3306"
LOCAL_USER="root"
LOCAL_PASS="password"
LOCAL_LEGACY_DB="CanoeWebsite_legacy"

MIGRATE_SCRIPT="run-migration-test.ts"

BACKUP_DIR="./backups"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/${REMOTE_DB}_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

echo "1. Streaming consistent dump of '${REMOTE_DB}' from ${REMOTE_HOST}..."
ssh -i "$SSH_KEY" "$REMOTE_HOST" \
  "mysqldump --single-transaction --quick --routines --triggers --hex-blob ${REMOTE_DB}" \
  | gzip > "$BACKUP_FILE"

echo "   Saved local snapshot to ${BACKUP_FILE} ($(du -h "$BACKUP_FILE" | cut -f1))"

echo "2. Recreating local '${LOCAL_LEGACY_DB}' database..."
MYSQL_PWD="$LOCAL_PASS" mysql -h "$LOCAL_HOST" -P "$LOCAL_PORT" -u "$LOCAL_USER" -e \
  "DROP DATABASE IF EXISTS \`${LOCAL_LEGACY_DB}\`; CREATE DATABASE \`${LOCAL_LEGACY_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

echo "3. Importing dump into '${LOCAL_LEGACY_DB}'..."
gunzip -c "$BACKUP_FILE" | MYSQL_PWD="$LOCAL_PASS" mysql -h "$LOCAL_HOST" -P "$LOCAL_PORT" -u "$LOCAL_USER" "$LOCAL_LEGACY_DB"

echo "4. Running TypeScript migration script (${MIGRATE_SCRIPT} --no-seed)..."
npx tsx "$MIGRATE_SCRIPT" --no-seed

if [[ "${1:-}" == "--dev" ]]; then
  echo "5. Starting dev server..."
  npm run dev
fi