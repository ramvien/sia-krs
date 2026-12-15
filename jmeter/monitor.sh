#!/bin/bash
# Merekam metrik MySQL, pool koneksi backend, dan CPU/memori container tiap 5 detik.
#   bash jmeter/monitor.sh <file.csv> <durasi_detik>
# Kredensial MySQL dibaca dari ../.env (MYSQL_ROOT_PASSWORD) bila ada.
OUT=${1:-monitor.csv}
mkdir -p "$(dirname "$OUT")"; OUT=$(realpath -m "$OUT")
DURATION=${2:-300}
INTERVAL=${INTERVAL:-5}
cd "$(dirname "$0")"
[ -f ../.env ] && set -a && . ../.env && set +a
BACKEND=${BACKEND_URL:-http://localhost:${PORT:-8080}}

if docker compose ps db >/dev/null 2>&1; then
  MYSQL=(docker compose exec -T db mysql -uroot "-p${MYSQL_ROOT_PASSWORD}" -N -B)
else
  MYSQL=(mysql -N -B)
fi

status() {
  "${MYSQL[@]}" -e "SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Threads_running',
    'Questions','Innodb_row_lock_waits','Innodb_row_lock_time','Slow_queries','Innodb_buffer_pool_reads',
    'Innodb_buffer_pool_read_requests','Innodb_deadlocks')" 2>/dev/null | awk '{printf "%s=%s;", $1, $2}'
}

echo "waktu,threads_connected,threads_running,qps,row_lock_waits,row_lock_time_ms,slow_queries,bp_disk_reads,pool_total,pool_free,pool_queued,cpu_db,mem_db,cpu_backend,mem_backend" > "$OUT"
END=$(( $(date +%s) + DURATION + 30 ))
PREV_Q=""; PREV_T=""
while [ "$(date +%s)" -lt "$END" ]; do
  NOW=$(date +%s)
  S=$(status)
  get() { echo "$S" | tr ';' '\n' | awk -F= -v k="$1" '$1==k{print $2}'; }
  Q=$(get Questions)
  QPS=""
  if [ -n "$PREV_Q" ] && [ -n "$Q" ]; then QPS=$(( (Q - PREV_Q) / (NOW - PREV_T) )); fi
  PREV_Q=$Q; PREV_T=$NOW
  POOL=$(curl -s --max-time 2 "$BACKEND/api/health" | python3 -c "import sys,json
try:
  p=json.load(sys.stdin)['pool']; print(f\"{p['total']},{p['free']},{p['queued']}\")
except Exception: print(',,')" 2>/dev/null)
  STATS=",,,"
  if command -v docker >/dev/null 2>&1; then
    STATS=$(docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' 2>/dev/null | awk '
      /db/ {dbc=$2; dbm=$3} /backend/ {bc=$2; bm=$3} END {printf "%s,%s,%s,%s", dbc, dbm, bc, bm}')
  fi
  echo "$(date '+%H:%M:%S'),$(get Threads_connected),$(get Threads_running),$QPS,$(get Innodb_row_lock_waits),$(get Innodb_row_lock_time),$(get Slow_queries),$(get Innodb_buffer_pool_reads),$POOL,$STATS" >> "$OUT"
  sleep "$INTERVAL"
done
