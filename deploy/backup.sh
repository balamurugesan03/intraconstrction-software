#!/usr/bin/env bash
# Nightly backup of the database and uploaded files (quotations, designs, photos, receipts).
# Run from the project root:  bash deploy/backup.sh
# Cron (2:30 am daily):       30 2 * * * cd /var/www/intrainteriors-cms && bash deploy/backup.sh >> /var/log/intrainteriors-backup.log 2>&1
# Restore:                    mongorestore --uri "$MONGO_URI" --gzip --archive=db-<stamp>.gz --drop
#                             tar -xzf uploads-<stamp>.tar.gz -C server/
set -euo pipefail
DEST="${BACKUP_DIR:-/var/backups/intrainteriors}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d-%H%M)"
MONGO_URI="$(grep -E '^MONGO_URI=' server/.env | cut -d= -f2-)"
mkdir -p "$DEST"
mongodump --uri "$MONGO_URI" --gzip --archive="$DEST/db-$STAMP.gz"
tar -czf "$DEST/uploads-$STAMP.tar.gz" -C server uploads
find "$DEST" -type f -mtime +"$KEEP_DAYS" -delete
echo "✔ Backup $STAMP written to $DEST (kept $KEEP_DAYS days)"
