# Tahap 4: Analisis Load & Stress Test dengan JMeter

Proyek: SIA-KRS, Kelompok 6 | Penanggung jawab: Anggota 3 | Tanggal uji: 15 Desember 2026

Dokumen ini memuat rencana uji, hasil load test dan stress test, analisis bottleneck, breaking point, dan rekomendasi.
Seluruh angka diambil dari bukti di `docs/bukti/`.

## 1. Tujuan

1. Mengukur performa SIA-KRS pada beban normal (**load test**, 50 user).
2. Mencari batas kemampuan sistem (**stress test**, bertahap 10 → 25 → 50 → 100 → 200 user).
3. Mengidentifikasi bottleneck dan memastikan data tetap konsisten setelah beban tulis KRS.

## 2. Lingkungan uji

| Komponen | Spesifikasi | Bukti |
|---|---|---|
| Host | Intel Core i3-7020U @ 2.30 GHz, 2 core / 4 thread, RAM 7.9 GB | `lampiran/35_host_cpu.png`, `36_host_ram.png` |
| Disk | SSD SATA (JOINT H500 256 GB) dan ADATA Legend 710 (512 GB) | `lampiran/04_spesifikasi_disk.png` |
| Docker | 4 CPU, memori 3.762 GiB | `lampiran/05_docker_cpu_memori.png` |
| Layanan | `web` (nginx 1.27-alpine, port 8080), `backend`, `db` (MySQL 8.0) | `lampiran/29_docker_compose_ps.png` |
| MySQL | 8.0.46; `innodb_buffer_pool_size` = 134217728 (128 MB); `max_connections` = 151; `long_query_time` = 10; `slow_query_log` = OFF | `lampiran/01`, `02` |
| Pool koneksi backend | limit 10 | `lampiran/30_smoke_test_10u_konsistensi.png` |
| Alat uji | Apache JMeter 5.6.3, mode non-GUI | `lampiran/11_jmeter_testplan.png` |

Seluruh komponen (JMeter, nginx, backend, MySQL) berjalan di satu mesin. Lihat batasan di bagian 9.

## 3. Rencana pengujian (`rencana.jmx`)

Test Plan "SIA-KRS - Load & Stress Test (Kelompok 6)" memakai variabel `host`, `port`, `protocol` (default `localhost:8080`, `http`).
Semua Thread Group memakai *Specify Thread Lifetime* dengan durasi `${__P(duration,300)}` detik, ramp-up `${__P(rampup,60)}` detik, dan loop tak hingga.

| Skenario | Thread Group | Properti jumlah user (default) | Alur |
|---|---|---|---|
| S1 | Login mahasiswa | `t_login` (2) | Login memakai `mahasiswa_login.csv` (nim, password) |
| S2 | Pencarian KRS (tabel besar) | `t_cari` (6) | Login staf sekali per thread, Cari KRS dengan kata kunci dari CSV, halaman 2 bila ada |
| S3 | Laporan / agregasi | `t_laporan` (2) | Login pimpinan sekali per thread, Laporan ringkasan per semester |
| S4 | Transaksi tulis KRS | `t_tulis` (2) | Login mahasiswa (lunas, belum isi KRS), Lihat penawaran, bila ada kelas: Ambil KRS (POST `/api/krs`), bila berhasil: Batal KRS (DELETE `/api/krs/${id_krs}`) |

Elemen pendukung:

- **Think time**: Uniform Random Timer, offset `think_min` = 1000 ms + acak sampai `think_range` = 2000 ms (jadi 1 sampai 3 detik).
- **Data uji**: CSV Data Set Config, UTF-8, *Recycle on EOF* = True, *Stop thread on EOF* = False, sharing mode All threads.
- **Validasi**: Response Assertion kode HTTP = 200; JSON Extractor `id_kelas` dari `$.data[*].id_kelas` (acak, default `NOT_FOUND`); If Controller `${__jexl3("${id_kelas}" != "NOT_FOUND")}`.
- Listener GUI (Summary Report, View Results Tree) dinonaktifkan. Uji sebenarnya dijalankan non-GUI lewat `run_load.sh` dan `run_stress.sh`.

Bukti: `lampiran/10` sampai `24`.

## 4. Persiapan dan uji awal

Sebelum hasil resmi, ada beberapa uji awal. Hasilnya dicatat karena menjelaskan kenapa hasil resmi bisa dipercaya.

| Uji awal | Hasil | Penyebab | Bukti |
|---|---|---|---|
| Run dengan 6752 sampel | Error 100%, semua `HttpHostConnectException` | Aplikasi belum aktif, koneksi ditolak | `lampiran/25` sampai `27` |
| Run lain | Error 100%, kode 502 | Backend sedang restart (status `Restarting (1)` pada `docker compose ps`) | `lampiran/28`, `29` |
| Smoke test `run_load.sh 10 60` | Selesai, laporan HTML terbentuk | Pemeriksaan konsistensi: 0 pelanggaran | `lampiran/30` |

Setelah backend stabil (`db` status healthy), baru load dan stress test dijalankan.

## 5. Hasil load test (50 user)

Run `load_50u_20261215_145330`: 50 user (4 login, 30 cari, 8 laporan, 8 tulis), ramp-up 60 detik, durasi 300 detik.
Detail lengkap ada di `bukti/tahap4_load_ringkasan.md` dan dashboard `bukti/tahap4_dashboard_load.png`.

| Metrik | Hasil |
|---|---|
| Total sampel | 4113 |
| Error | 0 (0.00%) |
| Rata-rata respons | 1320 ms (median 819 ms) |
| P90 / P95 / P99 | 2350 / 3543 / 12452 ms |
| Respons maksimum | 19136 ms |
| Throughput | 13.50 request/detik |

Per skenario:

| Skenario | Avg ms | P95 ms | Throughput/s |
|---|---:|---:|---:|
| S1 Login | 1281 | 2930 | 1.12 |
| S2 Pencarian KRS | 931 | 2377 | 9.21 |
| S3 Laporan | 7801 | 14533 | 0.74 |
| S4 Transaksi tulis | 841 | 2174 | 2.59 |

Temuan load test:

- Tidak ada request gagal pada 50 user, termasuk 256 Ambil KRS (POST) dan 253 Batal KRS (DELETE) yang semuanya sukses.
- Skenario S1, S2, dan S4 punya P95 di bawah sekitar 3 detik.
- **S3 Laporan ringkasan jauh lebih lambat dari yang lain**: rata-rata 8076 ms dan P95 14554 ms, padahal hanya 218 sampel. Skenario ini yang menarik P95 dan P99 total naik.
- P95 total (3543 ms) sedikit melewati ambang 3000 ms yang dipakai pada kriteria breaking point. Penyebabnya S3, bukan merata di semua fitur.
- Login S1 relatif lambat (rata-rata 1281 ms) dibanding endpoint lain. Ini layak dicek, misalnya biaya hashing password.

## 6. Hasil stress test

Beban dinaikkan bertahap (10, 25, 50, 100, 200 user). Per tahap berlangsung kurang lebih 120 detik (diperkirakan dari sampel dibagi throughput).
Tabel lengkap ada di `bukti/tahap4_stress_ringkasan.md`, grafik di `bukti/tahap4_dashboard_stress.png`.

Run utama `stress_20261215_153518`:

| User | Throughput/s | Avg ms | P95 ms | Error % |
|---:|---:|---:|---:|---:|
| 10 | 4.5 | 235 | 1336 | 0.00 |
| 25 | 10.2 | 213 | 597 | 0.00 |
| 50 | 19.4 | 305 | 1140 | 0.00 |
| 100 | 19.4 | 2132 | 10724 | 0.44 |
| 200 | 14.9 | 9246 | 24775 | 2.70 |

Pola yang terlihat:

- Throughput naik hampir linear sampai 50 user, mendatar di 100 user (19.4), lalu **turun** di 200 user (14.9). Itu tanda sistem sudah jenuh dan malah berkurang efisiensinya.
- Waktu respons melonjak tajam di antara 50 dan 100 user (P95 dari 1140 ke 10724 ms).
- Error baru muncul di 100 user (0.44%) dan melewati 1% di 200 user (2.70%).
- P95 mencapai sekitar 30002 ms di 200 user, mengindikasikan sebagian request mentok di batas timeout 30 detik (dugaan, batas timeout tidak terlihat langsung di bukti).

## 7. Monitoring sumber daya

Data dari `monitor.csv` run `153518` (`bukti/tahap4_stress_ringkasan.md`, `lampiran/03`):

| User | qps_max | pool_queued_max | cpu_db_max | cpu_backend_max | lock_waits | slow_q |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 12 | 0 | 173% | 16% | +0 | +0 |
| 25 | 25 | 0 | 396% | 34% | +0 | +0 |
| 50 | 49 | 1 | 377% | 58% | +0 | +2 |
| 100 | 69 | 33 | 879% | 105% | +0 | +9 |
| 200 | 38 | 0 | 610% | 116% | +0 | +4 |

Catatan pembacaan:

- `lock_waits` tetap +0 di semua tahap, jadi **bukan masalah lock contention** antar transaksi tulis.
- CPU database jauh lebih tinggi daripada CPU backend di setiap tahap, jadi **beban terbesar ada di MySQL**, bukan di aplikasi.
- Di 100 user, antrean pool koneksi mencapai 33 (pool hanya 10 koneksi), selaras dengan lonjakan latensi.
- Query lambat (lebih dari 10 detik, sesuai `long_query_time`) tercatat +9 di 100 user dan +4 di 200 user.
- Nilai CPU di atas 400% melebihi jumlah CPU yang dilaporkan Docker (4). Angkanya berasal dari `docker stats` dan sebaiknya dibaca sebagai indikasi relatif, bukan ukuran absolut.

## 8. Konsistensi data

Setelah beban tulis, `cek_konsistensi.sh` dijalankan pada smoke test 10 user (`lampiran/30`):

| Pemeriksaan | Pelanggaran |
|---|---:|
| Kelas: terisi != jumlah KRS aktif | 0 |
| Kelas: terisi > kuota atau < 0 | 0 |
| (pemeriksaan ketiga terpotong di tangkapan layar, terkait semester pendaftaran) | 0 |
| MK sama diambil 2x dalam 1 semester | 0 |
| KRS oleh mahasiswa yang UKT-nya belum lunas | 0 |

Audit log mencatat 1066 INSERT dan 1019 DELETE pada rentang uji, sehingga operasi tulis benar-benar terekam.
Pemeriksaan konsistensi pada load 50 user dan stress test tidak ada di bukti yang dikirim.

## 9. Analisis bottleneck dan breaking point

**Breaking point.** Dengan kriteria error > 1% atau P95 > 3000 ms atau throughput turun:

- Run `153518` (utama): sekitar **100 user** (P95 10724 ms, error 0.44%).
- Run `150342` (pembanding): sekitar **50 user** (P95 3401 ms; di 100 user error 0.69%).
- Kesimpulan yang aman: sistem stabil sampai 25 user di kedua run, dan batas jenuhnya ada di **rentang 50 sampai 100 user**.

Kedua run berbeda cukup jauh pada 50 user (throughput 13.7 vs 19.4, P95 3401 vs 1140 ms). Bukti yang ada tidak mencatat penyebabnya.
Kemungkinan terkait kondisi awal sistem (misalnya cache atau status setelah restart), tetapi itu dugaan dan perlu dikonfirmasi lewat pengulangan uji.

**Bottleneck utama, berurutan:**

1. **Query laporan/agregasi (S3).** Paling lambat sejak 10 user (P95 Laporan 4098 ms) dan hampir selalu paling tinggi di semua tahap.
2. **CPU MySQL.** Jauh di atas CPU backend, tanpa lock wait, jadi masalahnya biaya eksekusi query.
3. **Pool koneksi backend (10).** Antrean sampai 33 di 100 user memperparah latensi setelah database jenuh.
4. **Sumber daya host.** i3-7020U (2 core) dengan memori Docker hanya 3.762 GiB, semua komponen berbagi mesin yang sama.

## 10. Rekomendasi

1. Aktifkan `slow_query_log` dan turunkan `long_query_time` (misalnya 1 detik), lalu `EXPLAIN` query laporan ringkasan untuk menentukan indeks atau perubahan query.
2. Pertimbangkan *caching* atau tabel agregat/materialized untuk laporan ringkasan, karena datanya jarang berubah per semester.
3. Naikkan `innodb_buffer_pool_size` dari 128 MB sesuai memori yang tersedia di Docker.
4. Evaluasi ukuran pool koneksi (10) setelah query dioptimalkan, bukan sebelumnya, agar tidak sekadar memindahkan antrean ke database.
5. Cek biaya proses login (S1 rata-rata 1281 ms di 50 user).
6. Ulangi stress test setelah optimasi dan pada kondisi awal yang sama, agar perbandingan sebelum dan sesudah bisa dipercaya.
7. Perbaiki baris 13 file `.env` (`Ganjil: command not found` muncul saat `run_load.sh`, kemungkinan nilai dengan spasi tidak diberi tanda kutip), dan set `BACKUP_DB_PASSWORD` untuk menghilangkan peringatan Docker Compose.

## 11. Batasan pengujian

- JMeter dan seluruh layanan berjalan di satu laptop berprosesor 2 core. Hasil kemungkinan lebih rendah daripada di server terpisah, dan JMeter sendiri ikut memakai CPU.
- Hanya satu run load test (50 user) yang terdokumentasi di bukti, dan dua run stress test dengan hasil yang berbeda.
- Hasil `uji_pendahuluan.js` dan `banding_query_cari.js` tidak ada di bukti yang dikirim, jadi tidak dibahas di sini.
- Data uji berasal dari 6 file CSV di `jmeter/data/`; isinya tidak dianalisis dalam dokumen ini.

## 12. Daftar bukti

| Berkas | Isi |
|---|---|
| `bukti/tahap4_load_ringkasan.md` | Ringkasan load test 50 user |
| `bukti/tahap4_stress_ringkasan.md` | Ringkasan stress test (dua run) dan data monitoring |
| `bukti/tahap4_dashboard_load.png` | Tabel statistik dashboard JMeter (load test) |
| `bukti/tahap4_dashboard_stress.png` | Grafik dashboard stress test (respons, throughput, error rate) |
| `bukti/lampiran/` | Tangkapan layar pendukung: konfigurasi JMeter, spesifikasi host, uji awal, terminal |
