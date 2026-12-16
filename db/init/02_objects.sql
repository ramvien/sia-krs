-- =====================================================================
--  02_objects.sql : function, view, dan trigger audit
--  Dijalankan ulang oleh generator SETELAH data besar dimuat, supaya
--  trigger audit tidak ikut tereksekusi 1 juta kali saat bulk load.
-- =====================================================================
USE sia;

-- ---------------------------------------------------------------------
-- FUNCTION
-- ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS fn_nilai_huruf;
DROP FUNCTION IF EXISTS fn_bobot;
DELIMITER $$
CREATE FUNCTION fn_nilai_huruf(p_angka DECIMAL(4,1)) RETURNS VARCHAR(2)
  DETERMINISTIC NO SQL
BEGIN
  RETURN CASE
    WHEN p_angka IS NULL THEN NULL
    WHEN p_angka >= 85 THEN 'A'
    WHEN p_angka >= 75 THEN 'AB'
    WHEN p_angka >= 65 THEN 'B'
    WHEN p_angka >= 55 THEN 'C'
    WHEN p_angka >= 40 THEN 'D'
    ELSE 'E' END;
END$$

CREATE FUNCTION fn_bobot(p_huruf VARCHAR(2)) RETURNS DECIMAL(2,1)
  DETERMINISTIC NO SQL
BEGIN
  RETURN CASE p_huruf
    WHEN 'A' THEN 4.0 WHEN 'AB' THEN 3.5 WHEN 'B' THEN 3.0
    WHEN 'C' THEN 2.0 WHEN 'D'  THEN 1.0 WHEN 'E' THEN 0.0
    ELSE NULL END;
END$$
DELIMITER ;

-- ---------------------------------------------------------------------
-- VIEW (menyembunyikan kolom sensitif / ringkasan)
-- ---------------------------------------------------------------------
-- 1) Data mahasiswa tanpa NIK, no HP, tanggal lahir, dan email
CREATE OR REPLACE SQL SECURITY DEFINER VIEW v_mahasiswa_publik AS
SELECT nim, nama, prodi, angkatan, status
FROM mahasiswa;

-- 2) Ringkasan nilai per semester & prodi (tanpa data individu)
CREATE OR REPLACE SQL SECURITY DEFINER VIEW v_rekap_nilai_prodi AS
SELECT k.semester,
       mk.prodi,
       COUNT(*)                                           AS jumlah_krs,
       ROUND(AVG(r.nilai_angka), 2)                       AS rata_nilai,
       ROUND(100 * AVG(r.status = 'LULUS'), 2)            AS persen_lulus
FROM krs r
JOIN kelas k        ON k.id_kelas = r.id_kelas
JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
WHERE r.status IN ('LULUS','TIDAK_LULUS')
GROUP BY k.semester, mk.prodi;

-- 3) Keterisian kelas (untuk operator / pimpinan)
CREATE OR REPLACE SQL SECURITY DEFINER VIEW v_keterisian_kelas AS
SELECT k.id_kelas, k.semester, k.kode_mk, mk.nama_mk, k.nama_kelas,
       d.nama AS dosen, k.kuota, k.terisi,
       ROUND(100 * k.terisi / k.kuota, 1) AS persen_terisi
FROM kelas k
JOIN mata_kuliah mk ON mk.kode_mk = k.kode_mk
JOIN dosen d        ON d.id_dosen = k.id_dosen;

-- 4) Row-level: akun MySQL dosen 'dsn_<nidn>' hanya melihat KRS kelasnya sendiri
CREATE OR REPLACE SQL SECURITY DEFINER VIEW v_krs_dosen AS
SELECT r.id_krs, r.nim, m.nama, k.kode_mk, k.semester, k.nama_kelas,
       r.status, r.nilai_angka, r.nilai_huruf
FROM krs r
JOIN kelas k     ON k.id_kelas = r.id_kelas
JOIN dosen d     ON d.id_dosen = k.id_dosen
JOIN mahasiswa m ON m.nim = r.nim
WHERE CONCAT('dsn_', d.nidn) = SUBSTRING_INDEX(USER(), '@', 1);

-- ---------------------------------------------------------------------
-- TRIGGER AUDIT  (siapa = akun MySQL + pengguna aplikasi, kapan, apa)
-- Backend men-set @app_user di awal setiap transaksi tulis.
-- ---------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_krs_ai;
DROP TRIGGER IF EXISTS trg_krs_au;
DROP TRIGGER IF EXISTS trg_krs_ad;
DROP TRIGGER IF EXISTS trg_mhs_ai;
DROP TRIGGER IF EXISTS trg_mhs_au;
DROP TRIGGER IF EXISTS trg_mhs_ad;
DROP TRIGGER IF EXISTS trg_mk_ai;
DROP TRIGGER IF EXISTS trg_mk_au;
DROP TRIGGER IF EXISTS trg_mk_ad;
DROP TRIGGER IF EXISTS trg_user_au;
DROP TRIGGER IF EXISTS trg_bayar_au;

DELIMITER $$
CREATE TRIGGER trg_krs_ai AFTER INSERT ON krs FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_baru)
  VALUES (USER(), @app_user, 'krs', 'INSERT', NEW.id_krs,
          JSON_OBJECT('nim', NEW.nim, 'id_kelas', NEW.id_kelas, 'status', NEW.status))$$

CREATE TRIGGER trg_krs_au AFTER UPDATE ON krs FOR EACH ROW
BEGIN
  IF NOT (NEW.status <=> OLD.status) OR NOT (NEW.nilai_angka <=> OLD.nilai_angka)
     OR NOT (NEW.id_kelas <=> OLD.id_kelas) THEN
    INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_lama, data_baru)
    VALUES (USER(), @app_user, 'krs', 'UPDATE', NEW.id_krs,
            JSON_OBJECT('status', OLD.status, 'nilai_angka', OLD.nilai_angka, 'nilai_huruf', OLD.nilai_huruf, 'id_kelas', OLD.id_kelas),
            JSON_OBJECT('status', NEW.status, 'nilai_angka', NEW.nilai_angka, 'nilai_huruf', NEW.nilai_huruf, 'id_kelas', NEW.id_kelas));
  END IF;
END$$

CREATE TRIGGER trg_krs_ad AFTER DELETE ON krs FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_lama)
  VALUES (USER(), @app_user, 'krs', 'DELETE', OLD.id_krs,
          JSON_OBJECT('nim', OLD.nim, 'id_kelas', OLD.id_kelas, 'status', OLD.status,
                      'nilai_angka', OLD.nilai_angka))$$

CREATE TRIGGER trg_mhs_ai AFTER INSERT ON mahasiswa FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_baru)
  VALUES (USER(), @app_user, 'mahasiswa', 'INSERT', NEW.nim,
          JSON_OBJECT('nama', NEW.nama, 'prodi', NEW.prodi, 'angkatan', NEW.angkatan, 'status', NEW.status))$$

CREATE TRIGGER trg_mhs_au AFTER UPDATE ON mahasiswa FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_lama, data_baru)
  VALUES (USER(), @app_user, 'mahasiswa', 'UPDATE', NEW.nim,
          JSON_OBJECT('nama', OLD.nama, 'prodi', OLD.prodi, 'status', OLD.status, 'ipk', OLD.ipk,
                      'kota_asal', OLD.kota_asal, 'nik_diubah', NOT (OLD.nik_bidx <=> NEW.nik_bidx)),
          JSON_OBJECT('nama', NEW.nama, 'prodi', NEW.prodi, 'status', NEW.status, 'ipk', NEW.ipk,
                      'kota_asal', NEW.kota_asal))$$

CREATE TRIGGER trg_mhs_ad AFTER DELETE ON mahasiswa FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_lama)
  VALUES (USER(), @app_user, 'mahasiswa', 'DELETE', OLD.nim,
          JSON_OBJECT('nama', OLD.nama, 'prodi', OLD.prodi, 'angkatan', OLD.angkatan))$$

CREATE TRIGGER trg_mk_ai AFTER INSERT ON mata_kuliah FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_baru)
  VALUES (USER(), @app_user, 'mata_kuliah', 'INSERT', NEW.kode_mk,
          JSON_OBJECT('nama_mk', NEW.nama_mk, 'sks', NEW.sks, 'semester', NEW.semester, 'prodi', NEW.prodi))$$

CREATE TRIGGER trg_mk_au AFTER UPDATE ON mata_kuliah FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_lama, data_baru)
  VALUES (USER(), @app_user, 'mata_kuliah', 'UPDATE', NEW.kode_mk,
          JSON_OBJECT('nama_mk', OLD.nama_mk, 'sks', OLD.sks, 'semester', OLD.semester, 'prodi', OLD.prodi),
          JSON_OBJECT('nama_mk', NEW.nama_mk, 'sks', NEW.sks, 'semester', NEW.semester, 'prodi', NEW.prodi))$$

CREATE TRIGGER trg_mk_ad AFTER DELETE ON mata_kuliah FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_lama)
  VALUES (USER(), @app_user, 'mata_kuliah', 'DELETE', OLD.kode_mk,
          JSON_OBJECT('nama_mk', OLD.nama_mk, 'sks', OLD.sks))$$

-- perubahan akun (password tidak pernah ditulis ke log, hanya penanda)
CREATE TRIGGER trg_user_au AFTER UPDATE ON app_user FOR EACH ROW
BEGIN
  IF NOT (OLD.password_hash <=> NEW.password_hash) OR NOT (OLD.role <=> NEW.role)
     OR NOT (OLD.aktif <=> NEW.aktif) THEN
    INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_lama, data_baru)
    VALUES (USER(), @app_user, 'app_user', 'UPDATE', NEW.username,
            JSON_OBJECT('role', OLD.role, 'aktif', OLD.aktif),
            JSON_OBJECT('role', NEW.role, 'aktif', NEW.aktif,
                        'password_diubah', NOT (OLD.password_hash <=> NEW.password_hash)));
  END IF;
END$$

CREATE TRIGGER trg_bayar_au AFTER UPDATE ON pembayaran FOR EACH ROW
  INSERT INTO audit_log (db_user, app_user, tabel, aksi, pk, data_lama, data_baru)
  VALUES (USER(), @app_user, 'pembayaran', 'UPDATE', NEW.id_pembayaran,
          JSON_OBJECT('status', OLD.status, 'nominal', OLD.nominal),
          JSON_OBJECT('status', NEW.status, 'nominal', NEW.nominal))$$
DELIMITER ;
