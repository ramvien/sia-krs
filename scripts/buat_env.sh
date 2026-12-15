#!/bin/bash
# Membuat file .env berisi password & kunci acak (sekali saja, sebelum docker compose up)
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .env ]; then echo ".env sudah ada, tidak ditimpa."; exit 0; fi
rnd() { openssl rand -base64 33 | tr -dc 'A-Za-z0-9' | head -c "${1:-24}"; }
cat > .env <<EOT
MYSQL_ROOT_PASSWORD=$(rnd)
APP_DB_USER=app_sia
APP_DB_PASSWORD=$(rnd)
BACKUP_DB_PASSWORD=$(rnd)
DEMO_DB_PASSWORD=$(rnd)
JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')
DATA_ENC_KEY=$(openssl rand -base64 32)
BIDX_KEY=$(openssl rand -base64 32)
DB_POOL_SIZE=10
REPORT_CACHE_SECONDS=0
ENABLE_VULN_DEMO=false
SEMESTER_PENDAFTARAN=2026/2027 Genap
SEMESTER_BERJALAN=2026/2027 Ganjil
EOT
chmod 600 .env
echo ".env dibuat. Simpan salinan DATA_ENC_KEY/BIDX_KEY di tempat aman: tanpa kunci itu NIK & no HP tidak bisa dibaca."
