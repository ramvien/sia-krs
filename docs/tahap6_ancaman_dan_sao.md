# Tahap 6: Ancaman dan Matriks SAO (Subjek, Aksi, Objek) SIA-KRS

## 1. Ancaman dan pengendalian
| Ancaman | Dampak | Pengendalian | Bukti |
|---|---|---|---|
| SQL injection | Akun dan hash password bocor | Prepared statement dan validasi input | `tahap6_sqli.png` |
| Pengguna melampaui wewenang | Data atau nilai diubah tanpa hak | RBAC, hak tingkat kolom, view | `tahap6_rbac.png` |
| Hak lama masih aktif | Akses tetap ada setelah tugas selesai | `REVOKE` | `tahap6_revoke.png` |
| Data pribadi dibaca dari database | NIK dan nomor HP bocor | Kolom terenkripsi, password di-hash bcrypt | `tahap6_enkripsi.png` |
| Perubahan data tanpa jejak | Pelaku tidak dapat ditelusuri | `audit_log` mencatat data lama dan baru | `tahap6_audit.png` |
| Akun aplikasi disalahgunakan | Tabel dihapus atau jejak audit hilang | Akun `app_sia` dengan hak minimum | hasil uji RBAC |
| Tabel terhapus | Kehilangan data | Full backup, binlog, PITR | bukti Tahap 5 |

## 2. Matriks SAO
| Subjek | Aksi yang diizinkan | Objek | Contoh yang ditolak (diuji) |
|---|---|---|---|
| Operator (`r_operator`) | Baca, ubah mata kuliah, ubah kolom status pembayaran | mahasiswa, mata_kuliah, pembayaran | Hapus mahasiswa, ubah nominal, ubah nilai, baca audit_log |
| Dosen (`r_dosen`) | Baca kelas sendiri, baca nim dan nama | `v_krs_dosen`, mahasiswa (kolom tertentu) | Baca NIK, baca atau ubah tabel krs langsung |
| Pimpinan (`r_pimpinan`) | Baca rekap dan data publik, dekan dapat meneruskan hak rekap | `v_rekap_nilai_prodi`, `v_mahasiswa_publik` | Baca tabel mahasiswa dan krs, kaprodi meneruskan hak |
| Auditor (`r_auditor`) | Baca | audit_log | Hapus jejak audit |
| DBA (`r_admin_db`) | Buat dan hapus tabel, memberikan role | skema `sia` | (tidak diuji) |
| Aplikasi (`app_sia`) | Baca krs, ubah `kelas.terisi` | krs, kelas | Ubah kuota, DROP, CREATE, tulis atau hapus audit_log, ubah pembayaran, baca `mysql.user` |

Daftar aksi hanya memuat yang diuji, bukan seluruh hak tiap role.

## 3. Hasil pengujian (16 Desember 2026)
- Uji RBAC: 34 PASS, 0 FAIL (`bukti_rbac_20261216_194200.txt`).
- Endpoint rentan: SQL injection berhasil membocorkan akun admin dan hash password.
- Endpoint prepared statement: 0 baris, input diperlakukan sebagai data.
- Endpoint validasi dan endpoint produksi: input ditolak (lebih dari 60 karakter).

## 4. Keterbatasan dan saran
- Endpoint rentan hanya untuk demo. `ENABLE_VULN_DEMO` harus `false` di luar pengujian.
- Pengujian memakai HTTP di localhost. Penggunaan nyata perlu HTTPS.
- File backup dikompres, tidak dienkripsi. Aksesnya perlu dibatasi atau dienkripsi.
- Password akun demo tertulis di skrip pengujian dan harus diganti sebelum penggunaan nyata.
