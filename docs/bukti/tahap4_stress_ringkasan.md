# Ringkasan Stress Test

Dua kali stress test dijalankan pada 15 Des 2026. Run kedua (`153518`) dipakai sebagai hasil utama
karena grafik dashboard dan data `monitor.csv` berasal dari run tersebut. Run pertama (`150342`) disimpan sebagai pembanding.

Kriteria breaking point: **error > 1% ATAU P95 > 3000 ms ATAU throughput turun**.

## Run utama: `stress_20261215_153518`

| User | Sampel | Throughput/s | Avg ms | P95 ms | P99 ms | Error % | P95 Login | P95 Cari | P95 Laporan | P95 Tulis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 539 | 4.5 | 235 | 1336 | 3698 | 0.00 | 261 | 585 | 4098 | 107 |
| 25 | 1202 | 10.2 | 213 | 597 | 4185 | 0.00 | 412 | 492 | 4764 | 228 |
| 50 | 2288 | 19.4 | 305 | 1140 | 3986 | 0.00 | 1157 | 1079 | 4710 | 608 |
| 100 | 2731 | 19.4 | 2132 | 10724 | 18708 | 0.44 | 8283 | 8650 | 16251 | 9643 |
| 200 | 1926 | 14.9 | 9246 | 24775 | 30002 | 2.70 | 26993 | 14914 | 30002 | 25106 |

**Breaking point (output `summarize.py`): sekitar 100 user**

## Run pembanding: `stress_20261215_150342`

| User | Sampel | Throughput/s | Avg ms | P95 ms | P99 ms | Error % | P95 Login | P95 Cari | P95 Laporan | P95 Tulis |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 530 | 4.5 | 269 | 1909 | 3174 | 0.00 | 299 | 391 | 3381 | 128 |
| 25 | 1105 | 9.0 | 409 | 2211 | 5585 | 0.00 | 538 | 686 | 6542 | 248 |
| 50 | 1648 | 13.7 | 1203 | 3401 | 11792 | 0.00 | 2454 | 2227 | 13817 | 1736 |
| 100 | 1444 | 11.0 | 5482 | 14476 | 27151 | 0.69 | 19884 | 10728 | 30011 | 11427 |
| 200 | 1604 | 10.9 | 12374 | 30002 | 30004 | 7.23 | 30003 | 17989 | 30004 | 29856 |

**Breaking point (output `summarize.py`): sekitar 50 user**

## Monitoring per step (run `153518`, dari `monitor.csv`)

| Step (user) | conn_max | running_max | qps_max | pool_queued_max | cpu_db_max | cpu_backend_max | lock_waits | slow_q |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 7 | 5 | 12 | 0 | 173% | 16% | +0 | +0 |
| 25 | 11 | 9 | 25 | 0 | 396% | 34% | +0 | +0 |
| 50 | 11 | 12 | 49 | 1 | 377% | 58% | +0 | +2 |
| 100 | 11 | 12 | 69 | 33 | 879% | 105% | +0 | +9 |
| 200 | 11 | 12 | 38 | 0 | 610% | 116% | +0 | +4 |

## Bukti visual

- Grafik dashboard (waktu respons, throughput, error rate): `tahap4_dashboard_stress.png`
- Terminal ringkasan: `lampiran/33_stress_run1_150342.png`, `lampiran/34_stress_run2_153518.png`
- Terminal monitoring: `lampiran/03_monitor_per_step_stress.png`
