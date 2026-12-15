# SIA-KRS: Sistem Informasi Akademik (Pengisian KRS)

Tugas Besar Sistem Basis Data, lanjutan dari Group Assignment #1 Kelompok 6 (mahasiswa, mata_kuliah, krs).
Isinya web 3-tier (frontend HTML+JS, backend Node.js/Express, MySQL 8.0) yang dijalankan dengan Docker Compose.
Datanya dibangkitkan dengan Python+Faker dan mencapai **1.015.901 baris KRS**. Repo ini juga memuat uji beban JMeter, backup + PITR, dan keamanan (RBAC, enkripsi, audit, SQL injection).

![Arsitektur](docs/diagram/arsitektur.png)

## Isi repositori

| Folder | Isi |
|---|---|
| `db/ga1/` | File SQL asli GA#1 (300 MK, 10.000 mahasiswa, KRS). Generator memakainya sebagai data awal. |
| `db/init/` | `01_schema.sql` (8 tabel + constraint + index), `02_objects.sql` (fungsi, view, trigger audit), `03_rbac.sql.tpl` + `03_rbac.sh` (role, user, GRANT) |
| `db/conf/my.cnf` | Konfigurasi MySQL: binlog ROW untuk PITR, slow log, buffer pool |
| `generator/` | `generate_data.py`: Faker + simulasi akademik 2018–2026 + bcrypt + AES-GCM + `LOAD DATA` |
| `backend/` | REST API Express (JWT, RBAC aplikasi, transaksi, enkripsi, demo SQLi) |
| `frontend/` | SPA HTML/CSS/JS (tanpa framework), dilayani nginx (`web/`) |
| `jmeter/` | `rencana.jmx` (4 skenario), skrip load/stress, monitor, ringkasan hasil, cek konsistensi |
| `backup/` | Skrip full/incremental/verify/PITR, `crontab.txt`, folder hasil `storage/` (tidak di-commit) |
| `security/` | `test_rbac.sh` (uji izin dua arah), `demo_sqli.sh` |
| `docs/` | Diagram ERD & arsitektur, screenshot, bukti pengujian |

## ERD

![ERD](docs/diagram/erd.png)

| Tabel | Jenis | Jumlah baris |
|---|---|---:|
| `krs` | transaksi (tabel besar) | 1.015.901 |
| `pembayaran` | transaksi | 159.806 |
| `kelas` | master/jadwal | 28.053 |
| `app_user` | akun | 23.078 |
| `mahasiswa` | master | 22.800 |
| `mata_kuliah` | master (referensi) | 300 |
| `dosen` | master (referensi) | 250 |
| `audit_log` | log (diisi trigger) | bertambah |

> Catatan: `dosen` dan `mata_kuliah` adalah tabel referensi yang memang kecil di dunia nyata (sama dengan GA#1: 300 MK, 59 dosen).
> Syarat master ≥ 3.000 baris dipenuhi oleh `mahasiswa` dan `kelas`, dan syarat transaksi lain ≥ 5.000 oleh `pembayaran`.

## Menjalankan (Docker)

Prasyarat: Docker Desktop / Docker Engine + Compose v2, RAM ≥ 4 GB.

```bash
# 1. Buat .env berisi password & kunci acak (tidak menimpa .env yang sudah ada)
bash scripts/buat_env.sh

# 2. Jalankan database, backend, dan web
docker compose up -d --build
docker compose ps                     # tunggu db "healthy"

# 3. Isi data (sekali saja; ±10–15 menit, mayoritas untuk hashing bcrypt 23 ribu akun)
docker compose --profile seed run --rm generator
#    ringkasan hasil: generator/output/ringkasan_generate.txt

# 4. Buka aplikasi
#    http://localhost:8080
```

Tanpa Docker: jalankan MySQL 8.0 dengan `db/conf/my.cnf`, lalu `01_schema.sql`, `02_objects.sql`, `03_rbac.sh`, dan
`python generator/generate_data.py` (set `DB_HOST`, `MYSQL_ROOT_PASSWORD`, `DATA_ENC_KEY`, `BIDX_KEY`).
Setelah itu jalankan `cd backend && npm ci && node src/server.js` dengan variabel dari `.env` (`SERVE_FRONTEND=true` agar frontend ikut dilayani di :3000).

### Akun demo

| Role | Username | Password |
|---|---|---|
| Admin | `admin` | `Admin#2026` |
| Staf BAA (admin) | `baa01` … `baa20` | `Baa#2026NN` (mis. `Baa#202601`) |
| Pimpinan | `dekan`, `wadek1`, `kaprodi_if`, `kaprodi_si`, … | `Pimpinan#2026` |
| Dosen | NIDN dosen | `Dosen@` + 4 digit terakhir NIDN |
| Mahasiswa | NIM | tanggal lahir `ddmmyyyy` |

Contoh akun mahasiswa yang siap mengisi KRS ada di `jmeter/data/mahasiswa_tulis.csv`.
**Password demo hanya untuk lingkungan lokal.**

## Fitur aplikasi

* **Login berbasis role** (bcrypt + JWT). Menu dan endpoint dibatasi per role: mahasiswa, dosen, admin, pimpinan.
* **CRUD** pada tabel `mahasiswa` dan `mata_kuliah` (admin). Keduanya divalidasi di frontend, backend, dan constraint DB.
* **Pencarian KRS** pada 1 juta baris dengan pagination keyset (`before=id_krs`). Hasil dibatasi menurut role, dan setiap respons mencantumkan waktu query.
* **Transaksi Isi KRS** yang mengubah lebih dari satu tabel: `krs` INSERT, `kelas.terisi` +1, `audit_log`.
  Transaksi mengecek status mahasiswa, UKT lunas, batas SKS 24, MK ganda, dan kuota.
  Baris dikunci `FOR UPDATE` dengan urutan tetap, dan transaksi di-retry jika deadlock. Batal KRS adalah kebalikannya.
* **Input nilai** oleh dosen pengampu (fungsi `fn_nilai_huruf`).
* **Laporan** pimpinan: rekap per prodi, distribusi nilai, top-10 MK, tren per semester (agregasi 1 juta baris), dan keterisian kelas.
* **Audit log** dari trigger (siapa, kapan, data lama/baru dalam JSON).

## Uji beban (JMeter)

```bash
# export data uji (akun, filter pencarian) dari DB
MYSQL_ROOT_PASSWORD=... python3 jmeter/export_csv.py

# load test: 50 user, 5 menit (ubah argumen sesuai kebutuhan)
bash jmeter/run_load.sh 50 300

# stress test: naik bertahap 10→300 user, 3 menit per tahap, berhenti saat error > 10%
bash jmeter/run_stress.sh "10 25 50 100 200 300" 180

# setelah pengujian: pastikan data tetap konsisten
bash jmeter/cek_konsistensi.sh
```

Kebutuhan: Apache JMeter **5.6.x** di PATH dan Python3 + matplotlib untuk `summarize.py`.
Setiap run menghasilkan `results/<run>/`, yang berisi `hasil.jtl`, dashboard HTML (`html/index.html`), `monitor.csv` (QPS, koneksi, CPU container), dan `ringkasan.md` (avg/p90/p95/p99, throughput, error).
Untuk stress test juga ada tabel per tahap, titik jenuh, dan grafik `stress.png`.

Komposisi skenario: 10% login, 60% pencarian KRS (tabel besar), 15% laporan/agregasi, 15% transaksi tulis (ambil + batal KRS).
Eksperimen perbaikan yang sudah diuji (uji pendahuluan, `docs/bukti/uji_pendahuluan/`):
`SEARCH_DEFERRED_JOIN=true` (default; `false` = query versi awal) dan `REPORT_CACHE_SECONDS=60`.
Hasilnya: titik jenuh bergeser dari ±200 ke ±400 user, dan P95 pada 200 user turun dari 7,9 s ke 1,5 s.
Ulangi dengan JMeter: jalankan `run_stress.sh` sekali dengan `SEARCH_DEFERRED_JOIN=false REPORT_CACHE_SECONDS=0` dan sekali dengan perbaikan.
`jmeter/banding_query_cari.js` membuktikan bahwa kedua versi query memberi hasil identik.

> `jmeter/uji_pendahuluan.js` hanya simulator untuk mengecek skenario. **Bukan pengganti JMeter**, dan angkanya harus diganti dengan hasil JMeter di laporan.

## Backup & pemulihan

```bash
docker compose exec -T db bash /backup/scripts/backup_full.sh          # mysqldump --single-transaction + sha256 + media 2 + rotasi
docker compose exec -T db bash /backup/scripts/backup_incremental.sh   # salin binary log yang sudah ditutup
docker compose exec -T db bash /backup/scripts/verify_backup.sh        # uji restore ke DB sementara
docker compose exec -T db bash /backup/scripts/pitr_demo.sh            # SIMULASI BENCANA (DROP TABLE krs) + PITR — jangan di produksi!
```

* Jadwal: lihat `backup/crontab.txt` (full harian 01:00, binlog tiap 15 menit, verifikasi mingguan; ada juga versi Task Scheduler Windows).
* Strategi 3-2-1: media 1 `backup/storage`, media 2 `MEDIA2_DIR` (disk eksternal/NAS), offsite `OFFSITE_CMD` (mis. rclone).
* Target: **RPO ≤ 15 menit** (interval binlog; bisa mendekati 0 bila binlog langsung disalin ke media lain), sedangkan **RTO** diukur oleh `pitr_demo.sh`.
* Log seluruh backup tersimpan di `backup/storage/backup_log.csv`.

## Keamanan

* **RBAC MySQL** (`db/init/03_rbac.sql.tpl`): 5 role, 6 user, lebih dari 20 pengaturan akses `[A1]…[A20]`.
  Mencakup grant level kolom, `WITH GRANT OPTION`, `WITH ADMIN OPTION`, view row-level untuk dosen, dan skenario REVOKE.
  Uji dua arah (IZIN dan TOLAK): `docker compose exec -T db bash /security/test_rbac.sh`.
* **Least privilege**: backend memakai `app_sia` (bukan root), hanya dengan hak yang dibutuhkan, bahkan sampai level kolom (mis. `UPDATE(terisi)` pada `kelas`).
* **Enkripsi**: NIK dan no. HP dienkripsi AES-256-GCM di aplikasi. Kunci diambil dari environment (`.env`), bukan dari kode.
  Untuk NIK juga disimpan blind index HMAC agar tetap UNIQUE. Password memakai bcrypt, dan koneksi ke MySQL memakai TLS.
* **SQL injection**: `ENABLE_VULN_DEMO=true` lalu `bash security/demo_sqli.sh` membandingkan endpoint rentan (string concat) dengan endpoint aman (prepared statement + validasi).
  **Matikan lagi setelah demo.**
* **Audit trigger** pada `krs`, `mahasiswa`, `mata_kuliah`, `pembayaran`, `app_user` mencatat akun DB (`USER()`) dan user aplikasi (`@app_user`).

## Bukti pengujian (`docs/bukti/`)

| File | Isi |
|---|---|
| `bukti_rbac.txt` | 34 uji izin/tolak per akun (34 PASS) |
| `bukti_sqli.txt` | endpoint rentan vs aman |
| `bukti_backup_full.txt`, `bukti_backup_incremental.txt`, `backup_log.csv` | hasil backup + SHA-256 |
| `bukti_verify_backup.txt` | uji restore ke DB sementara |
| `bukti_pitr.log` | simulasi DROP TABLE krs + PITR (RTO 20 s, 0 transaksi hilang) |
| `uji_pendahuluan/` | ringkasan load/stress pendahuluan sebelum & sesudah perbaikan |

> Peringatan: `security/test_rbac.sh` menjalankan perintah destruktif (mis. `DROP TABLE`) yang **seharusnya ditolak**.
> Skrip ini mengecek `CURRENT_USER()` sebelum setiap uji dan berhenti bila login tidak sesuai. Tetap jangan jalankan di produksi.

## Pembagian kerja & commit

Setiap anggota melakukan commit atas bagiannya sendiri (ganti dengan nama anggota):

| Anggota | Bagian |
|---|---|
| Anggota 1 | Skema DB, generator data (`db/`, `generator/`) |
| Anggota 2 | Backend API & transaksi (`backend/`) |
| Anggota 3 | Frontend & laporan (`frontend/`, `web/`) |
| Anggota 4 | JMeter: load & stress test, analisis (`jmeter/`) |
| Anggota 5 | Backup, PITR, keamanan (`backup/`, `security/`) |

```bash
git config user.name "Nama Anggota"; git config user.email "email@student..."
git add <folder bagian sendiri>; git commit -m "feat(db): skema dan constraint"
```

## Lisensi data

Semua data mahasiswa, dosen, NIK, dan nomor HP adalah **data palsu** (Faker, locale id_ID) untuk keperluan tugas.
