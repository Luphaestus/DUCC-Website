#!/usr/bin/env bash
set -euo pipefail

# --- Configuration ---
LEGACY_HOST="root@100.75.198.5"
SSH_KEY="$HOME/.ssh/id_ed25519"
REMOTE_DB="CanoeWebsite"

OCI_SSH_ALIAS="oci-ducc"
OCI_APP_DIR="/home/opc/ducc"
LOCAL_LEGACY_DB="CanoeWebsite_legacy"

BACKUP_DIR="./backups"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
FILENAME="${REMOTE_DB}_${TIMESTAMP}.sql.gz"
LOCAL_BACKUP="${BACKUP_DIR}/${FILENAME}"

mkdir -p "$BACKUP_DIR"

echo "1. Downloading compressed dump of '${REMOTE_DB}' from ${LEGACY_HOST}..."
ssh -i "$SSH_KEY" "$LEGACY_HOST" \
  "mysqldump --single-transaction --quick --routines --triggers --hex-blob ${REMOTE_DB}" \
  | gzip > "$LOCAL_BACKUP"
echo "   Saved locally: ${LOCAL_BACKUP} ($(du -h "$LOCAL_BACKUP" | cut -f1))"

echo "2. Uploading dump to /tmp and migration script to ${OCI_SSH_ALIAS}..."
scp "$LOCAL_BACKUP" "${OCI_SSH_ALIAS}:/tmp/${FILENAME}"
scp ./run-migration-test.ts "${OCI_SSH_ALIAS}:${OCI_APP_DIR}/run-migration-test.ts"

echo "3. Importing dump and running migration locally on ${OCI_SSH_ALIAS}..."
ssh "$OCI_SSH_ALIAS" "bash -s" << EOF_REMOTE
  set -euo pipefail
  cd "${OCI_APP_DIR}"

  # Copy updated migration script directly into the running container
  docker cp run-migration-test.ts ducc-app-1:/app/run-migration-test.ts

  # Extract DB_ROOT_PASSWORD safely
  DB_ROOT_PASS=\$(grep '^DB_ROOT_PASSWORD=' .env | cut -d= -f2- | tr -d '\r' | sed -e 's/^["'\'']//' -e 's/["'\'']\$//')

  echo "   -> Recreating '${LOCAL_LEGACY_DB}' inside db container..."
  docker compose exec -T -e MYSQL_PWD="\$DB_ROOT_PASS" db mysql -u root -e \
    "DROP DATABASE IF EXISTS \\\`${LOCAL_LEGACY_DB}\\\`; CREATE DATABASE \\\`${LOCAL_LEGACY_DB}\\\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" < /dev/null

  echo "   -> Importing /tmp/${FILENAME} into '${LOCAL_LEGACY_DB}'..."
  gunzip -c "/tmp/${FILENAME}" | docker compose exec -T -e MYSQL_PWD="\$DB_ROOT_PASS" db mysql -u root "${LOCAL_LEGACY_DB}"

  echo "   -> Running run-migration-test.ts inside app container..."
  docker compose exec -T -e DB_HOST=db -e DB_PORT=3306 app npx tsx run-migration-test.ts --no-seed < /dev/null

  echo "   -> Cleaning up remote dump file and restarting app..."
  rm -f "/tmp/${FILENAME}"
  docker compose restart app
EOF_REMOTE

echo "Done. OCI database and files migrated locally on server."
