-- =====================================================================
--  03_rbac.sql.tpl : RBAC, akun aplikasi (least privilege), akun backup
--  Placeholder ${...} diganti oleh 03_rbac.sh dari environment variable,
--  jadi password tidak pernah ditulis di repositori.
-- =====================================================================
USE sia;

-- ---------------------------------------------------------------------
-- 1. ROLE (izin diberikan ke role, role diberikan ke user)
-- ---------------------------------------------------------------------
DROP ROLE IF EXISTS r_admin_db, r_operator, r_dosen, r_pimpinan, r_auditor;
CREATE ROLE r_admin_db, r_operator, r_dosen, r_pimpinan, r_auditor;

-- r_admin_db : DBA / pengelola basis data
GRANT ALL PRIVILEGES ON sia.* TO r_admin_db;                                  -- [A1]

-- r_operator : staf BAA (operator akademik) - kelola data master, tanpa DELETE
GRANT SELECT, INSERT, UPDATE ON sia.mahasiswa   TO r_operator;               -- [A2]
GRANT SELECT, INSERT, UPDATE ON sia.mata_kuliah TO r_operator;               -- [A3]
GRANT SELECT, INSERT, UPDATE ON sia.kelas       TO r_operator;               -- [A4]
GRANT SELECT ON sia.krs TO r_operator;                                       -- [A5]
GRANT SELECT ON sia.pembayaran TO r_operator;                                -- [A6]
GRANT UPDATE (status, metode, tanggal_bayar) ON sia.pembayaran TO r_operator; -- [A7] tingkat kolom

-- r_dosen : hanya lewat view row-level + kolom non-sensitif mahasiswa
GRANT SELECT ON sia.v_krs_dosen TO r_dosen;                                  -- [A8]
GRANT SELECT (nim, nama, prodi, angkatan) ON sia.mahasiswa TO r_dosen;       -- [A9] tingkat kolom
GRANT SELECT ON sia.mata_kuliah TO r_dosen;                                  -- [A10]

-- r_pimpinan : manajer (dekan/kaprodi) - hanya ringkasan
GRANT SELECT ON sia.v_rekap_nilai_prodi TO r_pimpinan;                       -- [A11]
GRANT SELECT ON sia.v_keterisian_kelas  TO r_pimpinan;                       -- [A12]
GRANT SELECT ON sia.v_mahasiswa_publik  TO r_pimpinan;                       -- [A13]

-- r_auditor : hanya membaca jejak audit
GRANT SELECT ON sia.audit_log TO r_auditor;                                  -- [A14]

-- ---------------------------------------------------------------------
-- 2. USER manusia -> diberi ROLE
-- ---------------------------------------------------------------------
DROP USER IF EXISTS 'dba_ari'@'%', 'op_jeksen'@'%', 'kaprodi_arvin'@'%',
                    'dekan_treas'@'%', 'auditor_spi'@'%';
CREATE USER 'dba_ari'@'%'       IDENTIFIED BY '${DEMO_DB_PASSWORD}' PASSWORD EXPIRE INTERVAL 90 DAY;
CREATE USER 'op_jeksen'@'%'     IDENTIFIED BY '${DEMO_DB_PASSWORD}' PASSWORD EXPIRE INTERVAL 90 DAY;
CREATE USER 'kaprodi_arvin'@'%' IDENTIFIED BY '${DEMO_DB_PASSWORD}' PASSWORD EXPIRE INTERVAL 90 DAY;
CREATE USER 'dekan_treas'@'%'   IDENTIFIED BY '${DEMO_DB_PASSWORD}' PASSWORD EXPIRE INTERVAL 90 DAY;
CREATE USER 'auditor_spi'@'%'   IDENTIFIED BY '${DEMO_DB_PASSWORD}' PASSWORD EXPIRE INTERVAL 90 DAY;

GRANT r_admin_db TO 'dba_ari'@'%' WITH ADMIN OPTION;   -- [A15] DBA boleh membagikan role
GRANT r_operator, r_dosen, r_pimpinan, r_auditor TO 'dba_ari'@'%' WITH ADMIN OPTION;  -- [A15] termasuk role operasional
GRANT r_operator TO 'op_jeksen'@'%';                    -- [A16]
GRANT r_pimpinan TO 'kaprodi_arvin'@'%';                -- [A17]
GRANT r_pimpinan TO 'dekan_treas'@'%';                  -- [A18]
GRANT r_auditor  TO 'auditor_spi'@'%';                  -- [A19]
-- Dekan boleh meneruskan hak lihat rekap nilai ke pejabat lain (WITH GRANT OPTION)
GRANT SELECT ON sia.v_rekap_nilai_prodi TO 'dekan_treas'@'%' WITH GRANT OPTION;   -- [A20]

SET DEFAULT ROLE ALL TO 'dba_ari'@'%', 'op_jeksen'@'%', 'kaprodi_arvin'@'%',
                        'dekan_treas'@'%', 'auditor_spi'@'%';

-- ---------------------------------------------------------------------
-- 3. AKUN APLIKASI (least privilege) - backend TIDAK memakai root
--    Hanya DML yang benar-benar dipakai aplikasi; tanpa DROP/ALTER/CREATE/GRANT,
--    tanpa akses tulis ke audit_log, dan UPDATE dibatasi per kolom.
-- ---------------------------------------------------------------------
DROP USER IF EXISTS '${APP_DB_USER}'@'%';
CREATE USER '${APP_DB_USER}'@'%' IDENTIFIED BY '${APP_DB_PASSWORD}' WITH MAX_USER_CONNECTIONS 300;
GRANT SELECT, INSERT, UPDATE, DELETE ON sia.mahasiswa   TO '${APP_DB_USER}'@'%';   -- CRUD mahasiswa
GRANT SELECT, INSERT, UPDATE, DELETE ON sia.mata_kuliah TO '${APP_DB_USER}'@'%';   -- CRUD mata kuliah
GRANT SELECT, INSERT ON sia.kelas TO '${APP_DB_USER}'@'%';
GRANT UPDATE (terisi) ON sia.kelas TO '${APP_DB_USER}'@'%';                         -- hanya kolom terisi
GRANT SELECT, INSERT, DELETE ON sia.krs TO '${APP_DB_USER}'@'%';
GRANT UPDATE (status, nilai_angka, nilai_huruf) ON sia.krs TO '${APP_DB_USER}'@'%';
GRANT SELECT ON sia.pembayaran TO '${APP_DB_USER}'@'%';
GRANT SELECT ON sia.dosen      TO '${APP_DB_USER}'@'%';
GRANT SELECT, INSERT, DELETE ON sia.app_user TO '${APP_DB_USER}'@'%';
GRANT UPDATE (password_hash, last_login) ON sia.app_user TO '${APP_DB_USER}'@'%';
GRANT SELECT ON sia.audit_log  TO '${APP_DB_USER}'@'%';                             -- baca saja
GRANT SELECT ON sia.v_keterisian_kelas TO '${APP_DB_USER}'@'%';
GRANT EXECUTE ON FUNCTION sia.fn_nilai_huruf TO '${APP_DB_USER}'@'%';

-- ---------------------------------------------------------------------
-- 4. AKUN BACKUP (dipakai skrip mysqldump & FLUSH BINARY LOGS)
-- ---------------------------------------------------------------------
DROP USER IF EXISTS 'backup_user'@'%';
CREATE USER 'backup_user'@'%' IDENTIFIED BY '${BACKUP_DB_PASSWORD}';
GRANT SELECT, SHOW VIEW, TRIGGER, LOCK TABLES, EVENT ON sia.* TO 'backup_user'@'%';
GRANT RELOAD, PROCESS, REPLICATION CLIENT ON *.* TO 'backup_user'@'%';
GRANT SHOW_ROUTINE ON *.* TO 'backup_user'@'%';          -- --routines (MySQL >= 8.0.20)

FLUSH PRIVILEGES;
