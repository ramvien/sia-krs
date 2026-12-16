# Tahap 5: Rencana Backup dan Recovery SIA-KRS

## 1. Tujuan
Data SIA-KRS dapat dipulihkan setelah kerusakan atau penghapusan data, termasuk perubahan setelah full backup terakhir (point-in-time recovery, PITR).

## 2. Strategi
| Jenis | Cara | Jadwal rencana | Skrip |
|---|---|---|---|
| Full backup | mysqldump, dikompres gzip | Harian, 01:00 | `backup_full.sh` |
| Incremental | Salin binary log yang sudah ditutup | Tiap 15 menit | `backup_incremental.sh` |
| Uji restore | Cek SHA-256, restore ke database sementara, bandingkan jumlah baris | Berkala | `verify_backup.sh` |

Hasil backup disimpan di `backup/storage/`, dengan salinan full backup di `backup/media2/`.
Target RPO: paling lama 15 menit, dengan syarat jadwal incremental aktif.

## 3. Prosedur pemulihan (PITR)
1. Hentikan aplikasi (backend).
2. Amankan binlog terakhir.
3. Cari posisi tepat sebelum kejadian yang merusak data.
4. Restore full backup terakhir sebelum kejadian.
5. Putar ulang binlog dari posisi saat backup sampai posisi sebelum kejadian, memakai `mysqlbinlog`.
6. Bandingkan jumlah baris dan `CHECKSUM TABLE`, lalu jalankan aplikasi kembali.

## 4. Hasil pengujian (16 Desember 2026)
| Pengujian | Hasil |
|---|---|
| Full backup (15:30) | Berhasil, 21 MB, dump 8,7 detik |
| Incremental (15:32) | Berhasil, 2 file binlog dalam 1 detik |
| Uji restore (15:34) | Berhasil, jumlah baris 7 tabel cocok, 75 detik |
| Jadwal full backup (Task Scheduler) | Terdaftar (01:00), lalu dihapus setelah pengambilan bukti; eksekusi terjadwal tidak diuji |
| PITR otomatis `pitr_demo.sh` (15:42) | Berhenti di replay binlog karena `mysqlbinlog` tidak ada di image MySQL |
| PITR diselesaikan manual (16:49) | Berhasil: `krs` 1.016.201 baris, checksum `krs` 3603429753 dan `kelas` 1698796763 sama dengan sebelum `DROP TABLE` |
| PITR otomatis setelah perbaikan (17:14) | Berhasil: `krs` 1.016.501 baris, checksum cocok, restore 69 detik, RTO 71 detik |

## 5. Kendala dan keterbatasan
- Image `mysql:8.0` tidak menyertakan `mysqlbinlog`. Diperbaiki di `db/Dockerfile` (diambil dari paket client MySQL), lalu PITR diuji ulang.
- Drive C: sempat penuh sehingga penyimpanan Docker mengalami `input/output error`. Ruang disk perlu dipantau.
- Media kedua masih di laptop yang sama. Untuk penggunaan nyata, salinan harus disimpan di perangkat atau lokasi terpisah.
