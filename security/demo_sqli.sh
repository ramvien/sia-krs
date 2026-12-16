#!/bin/bash
# =====================================================================
#  DEMO SQL INJECTION (Tahap 6 no. 8) - versi rentan vs versi aman
#  Syarat: backend dijalankan dengan ENABLE_VULN_DEMO=true (HANYA di lokal)
#    ENABLE_VULN_DEMO=true docker compose up -d backend
#    bash security/demo_sqli.sh            (default http://localhost:8080)
# =====================================================================
set -euo pipefail
BASE=${1:-http://localhost:8080}
TOKEN=$(curl -s "$BASE/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"Admin#2026"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")
SERANGAN="x' UNION SELECT username, password_hash, role, id_user FROM app_user WHERE role='admin' -- "
ENC=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$SERANGAN")
show() { python3 -c "
import sys, json
d = json.load(sys.stdin)
print('  versi        :', d.get('versi'))
print('  SQL dijalankan:', d.get('sql_dijalankan', d.get('message')))
if 'parameter' in d: print('  parameter    :', d['parameter'])
print('  jumlah baris :', d.get('jumlah'))
for r in (d.get('data') or [])[:4]: print('   ', r)
if not d.get('ok'): print('  DITOLAK      :', d.get('message'))"; }

echo "Input serangan: $SERANGAN"
echo; echo "=== 1. Endpoint RENTAN (string concatenation) ==="
curl -s "$BASE/api/demo/rentan/mahasiswa?nama=$ENC" -H "Authorization: Bearer $TOKEN" | show
echo "  -> Penyerang mendapat username & hash password admin dari tabel app_user."

echo; echo "=== 2. Endpoint AMAN: prepared statement saja ==="
curl -s "$BASE/api/demo/aman-tanpa-validasi/mahasiswa?nama=$ENC" -H "Authorization: Bearer $TOKEN" | show
echo "  -> Input diperlakukan sebagai DATA (dicari sebagai teks nama), bukan perintah SQL: 0 baris."

echo; echo "=== 3. Endpoint AMAN: validasi input + prepared statement ==="
curl -s "$BASE/api/demo/aman/mahasiswa?nama=$ENC" -H "Authorization: Bearer $TOKEN" | show
curl -s "$BASE/api/demo/aman/mahasiswa?nama=$(python3 -c "import urllib.parse;print(urllib.parse.quote(\"' OR '1'='1\"))")" \
  -H "Authorization: Bearer $TOKEN" | show
echo "  -> Ditolak di lapisan validasi sebelum menyentuh database."

echo; echo "=== 4. Endpoint produksi /api/mahasiswa?q=<serangan> ==="
curl -s "$BASE/api/mahasiswa?q=$ENC" -H "Authorization: Bearer $TOKEN" | show
