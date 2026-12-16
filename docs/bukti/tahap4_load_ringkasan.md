# Ringkasan Load Test: `load_50u_20261215_145330`

Parameter: `users=50 t_login=4 t_cari=30 t_laporan=8 t_tulis=8 rampup=60 duration=300`

Sumber: `jmeter/results/load_50u_20261215_145330/ringkasan.md` (dibuat oleh `summarize.py`).
Seluruh waktu dalam milidetik (ms).

## Per skenario

| Skenario | Jumlah | Avg ms | P50 | P90 | P95 | P99 | Max | Error % | Throughput/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| S1 Login | 338 | 1281 | 1208 | 2467 | 2930 | 3681 | 4272 | 0.00 | 1.12 |
| S2 Pencarian KRS | 2772 | 931 | 770 | 1987 | 2377 | 3276 | 8127 | 0.00 | 9.21 |
| S3 Laporan | 226 | 7801 | 8006 | 13336 | 14533 | 17140 | 19136 | 0.00 | 0.74 |
| S4 Transaksi tulis | 777 | 841 | 683 | 1829 | 2174 | 3136 | 4560 | 0.00 | 2.59 |
| **TOTAL** | 4113 | 1320 | 819 | 2350 | 3543 | 12452 | 19136 | 0.00 | 13.50 |

## Per sampler

| Sampler | Jumlah | Avg ms | P50 | P90 | P95 | P99 | Max | Error % | Throughput/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| S1 Login | 338 | 1281 | 1208 | 2467 | 2930 | 3681 | 4272 | 0.00 | 1.12 |
| S2 Cari KRS | 1402 | 987 | 794 | 2075 | 2544 | 4533 | 8127 | 0.00 | 4.71 |
| S2 Cari KRS halaman 2 | 1340 | 883 | 755 | 1903 | 2263 | 2746 | 3779 | 0.00 | 4.55 |
| S2 Login staf | 30 | 460 | 256 | 1175 | 1635 | 2098 | 2232 | 0.00 | 0.50 |
| S3 Laporan ringkasan | 218 | 8076 | 8300 | 13393 | 14554 | 17278 | 19136 | 0.00 | 0.72 |
| S3 Login pimpinan | 8 | 303 | 284 | 460 | 589 | 691 | 717 | 0.00 | 0.15 |
| S4 Ambil KRS (POST) | 256 | 712 | 626 | 1564 | 1772 | 2116 | 2219 | 0.00 | 0.88 |
| S4 Batal KRS (DELETE) | 253 | 689 | 627 | 1411 | 1622 | 2151 | 4560 | 0.00 | 0.87 |
| S4 Lihat penawaran | 260 | 1129 | 1036 | 2429 | 2906 | 3608 | 3853 | 0.00 | 0.88 |
| S4 Login mahasiswa | 8 | 430 | 268 | 1004 | 1060 | 1104 | 1115 | 0.00 | 0.15 |

## Bukti visual

- Dashboard JMeter (tabel statistik): `tahap4_dashboard_load.png`
- Cuplikan terminal ringkasan: `lampiran/31_load50u_ringkasan_a.png`, `lampiran/32_load50u_ringkasan_b.png`
