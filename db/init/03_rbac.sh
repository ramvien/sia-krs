#!/bin/bash
# Mengisi placeholder password di 03_rbac.sql.tpl dari environment variable lalu menjalankannya.
# Dipanggil otomatis oleh image mysql (docker-entrypoint-initdb.d) atau manual:
#   APP_DB_PASSWORD=... BACKUP_DB_PASSWORD=... DEMO_DB_PASSWORD=... bash db/init/03_rbac.sh
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${APP_DB_USER:=app_sia}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD belum di-set}"
: "${BACKUP_DB_PASSWORD:?BACKUP_DB_PASSWORD belum di-set}"
: "${DEMO_DB_PASSWORD:?DEMO_DB_PASSWORD belum di-set}"

# escape karakter khusus untuk sed
esc() { printf '%s' "$1" | sed -e 's/[\/&|]/\\&/g' -e "s/'/''/g"; }
SQL=$(sed -e "s|\${APP_DB_USER}|$(esc "$APP_DB_USER")|g" \
          -e "s|\${APP_DB_PASSWORD}|$(esc "$APP_DB_PASSWORD")|g" \
          -e "s|\${BACKUP_DB_PASSWORD}|$(esc "$BACKUP_DB_PASSWORD")|g" \
          -e "s|\${DEMO_DB_PASSWORD}|$(esc "$DEMO_DB_PASSWORD")|g" "$DIR/03_rbac.sql.tpl")

if [ -n "${MYSQL_ROOT_PASSWORD:-}" ]; then
  printf '%s\n' "$SQL" | mysql -uroot -p"$MYSQL_ROOT_PASSWORD" ${MYSQL_HOST:+-h"$MYSQL_HOST"}
else
  printf '%s\n' "$SQL" | mysql   # memakai ~/.my.cnf
fi
echo "RBAC selesai: role, user, akun aplikasi, akun backup dibuat."
