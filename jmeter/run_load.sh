#!/bin/bash
# =====================================================================
#  LOAD TEST : beban normal (default 50 pengguna virtual, 5 menit)
#  Pemakaian : bash jmeter/run_load.sh [jumlah_user] [durasi_detik]
#  Butuh     : Apache JMeter 5.6.x di PATH (jmeter), aplikasi jalan di :8080
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")"
USERS=${1:-50}
DURATION=${2:-300}
RAMPUP=${RAMPUP:-60}
HOST=${HOST:-localhost}
PORT=${PORT:-8080}
STAMP=$(date +%Y%m%d_%H%M%S)
OUT="results/load_${USERS}u_${STAMP}"
mkdir -p "$OUT"

# komposisi skenario: 10% login, 60% cari, 15% laporan, 15% tulis
split() {
  local n=$1
  T_CARI=$(( (n * 60 + 50) / 100 )); T_LAP=$(( (n * 15 + 50) / 100 )); T_TULIS=$(( (n * 15 + 50) / 100 ))
  [ "$T_CARI" -lt 1 ] && T_CARI=1; [ "$T_LAP" -lt 1 ] && T_LAP=1; [ "$T_TULIS" -lt 1 ] && T_TULIS=1
  T_LOGIN=$(( n - T_CARI - T_LAP - T_TULIS )); [ "$T_LOGIN" -lt 1 ] && T_LOGIN=1
}
split "$USERS" || true
echo "Load test: $USERS user (login=$T_LOGIN cari=$T_CARI laporan=$T_LAP tulis=$T_TULIS), ramp-up ${RAMPUP}s, durasi ${DURATION}s"
echo "users=$USERS t_login=$T_LOGIN t_cari=$T_CARI t_laporan=$T_LAP t_tulis=$T_TULIS rampup=$RAMPUP duration=$DURATION" > "$OUT/parameter.txt"

# monitor MySQL & container selama pengujian
bash monitor.sh "$OUT/monitor.csv" "$DURATION" & MON=$!
trap 'kill $MON 2>/dev/null || true' EXIT

jmeter -n -t rencana.jmx -l "$OUT/hasil.jtl" -e -o "$OUT/laporan_html" -j "$OUT/jmeter.log" \
  -Jhost="$HOST" -Jport="$PORT" -Jrampup="$RAMPUP" -Jduration="$DURATION" \
  -Jt_login="$T_LOGIN" -Jt_cari="$T_CARI" -Jt_laporan="$T_LAP" -Jt_tulis="$T_TULIS"

wait $MON 2>/dev/null || true
python3 summarize.py "$OUT"
echo "Cek konsistensi data setelah pengujian:"
bash cek_konsistensi.sh | tee "$OUT/konsistensi.txt"
echo "Selesai. Laporan HTML JMeter: $OUT/laporan_html/index.html"
