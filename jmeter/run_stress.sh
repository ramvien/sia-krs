#!/bin/bash
# =====================================================================
#  STRESS TEST : beban dinaikkan bertahap sampai sistem melambat / error
#  Pemakaian   : bash jmeter/run_stress.sh ["10 25 50 100 200 300"] [durasi_per_tahap]
#  Berhenti otomatis bila error rate > 10% (breaking point sudah terlewati).
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")"
STEPS=${1:-"10 25 50 100 200 300"}
DURATION=${2:-180}
RAMPUP=${RAMPUP:-30}
HOST=${HOST:-localhost}
PORT=${PORT:-8080}
STAMP=$(date +%Y%m%d_%H%M%S)
ROOT="results/stress_${STAMP}"
mkdir -p "$ROOT"

for N in $STEPS; do
  T_CARI=$(( (N * 60 + 50) / 100 )); T_LAP=$(( (N * 15 + 50) / 100 )); T_TULIS=$(( (N * 15 + 50) / 100 ))
  [ "$T_CARI" -lt 1 ] && T_CARI=1; [ "$T_LAP" -lt 1 ] && T_LAP=1; [ "$T_TULIS" -lt 1 ] && T_TULIS=1
  T_LOGIN=$(( N - T_CARI - T_LAP - T_TULIS )); [ "$T_LOGIN" -lt 1 ] && T_LOGIN=1
  OUT="$ROOT/step_$(printf '%04d' "$N")"
  mkdir -p "$OUT"
  echo "=== Tahap $N user (login=$T_LOGIN cari=$T_CARI laporan=$T_LAP tulis=$T_TULIS) ==="
  echo "users=$N t_login=$T_LOGIN t_cari=$T_CARI t_laporan=$T_LAP t_tulis=$T_TULIS rampup=$RAMPUP duration=$DURATION" > "$OUT/parameter.txt"
  bash monitor.sh "$OUT/monitor.csv" "$DURATION" & MON=$!
  jmeter -n -t rencana.jmx -l "$OUT/hasil.jtl" -j "$OUT/jmeter.log" \
    -Jhost="$HOST" -Jport="$PORT" -Jrampup="$RAMPUP" -Jduration="$DURATION" \
    -Jt_login="$T_LOGIN" -Jt_cari="$T_CARI" -Jt_laporan="$T_LAP" -Jt_tulis="$T_TULIS" >/dev/null
  wait $MON 2>/dev/null || true
  ERR=$(python3 summarize.py "$OUT" --error-rate)
  echo "    error rate = ${ERR}%"
  sleep 20   # jeda agar sistem kembali tenang sebelum tahap berikutnya
  if python3 -c "import sys; sys.exit(0 if float('$ERR') > 10 else 1)"; then
    echo "Error rate > 10% -> berhenti. Breaking point berada di sekitar $N user."
    break
  fi
done
python3 summarize.py "$ROOT" --stress
bash cek_konsistensi.sh | tee "$ROOT/konsistensi.txt"
echo "Selesai: $ROOT (lihat ringkasan_stress.md dan grafik_stress.png)"
