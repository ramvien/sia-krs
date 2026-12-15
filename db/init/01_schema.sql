-- =====================================================================
--  SIA-KRS : Sistem Informasi Akademik - Pengisian KRS
--  Tugas Besar Sistem Basis Data - Kelompok 6
--  Pengembangan dari Group Assignment #1 (Indexing Project):
--    mahasiswa, mata_kuliah, krs  ->  + dosen, kelas, pembayaran,
--    app_user, audit_log
--  DBMS : MySQL 8.x, engine InnoDB, charset utf8mb4
-- =====================================================================
SET NAMES utf8mb4;
CREATE DATABASE IF NOT EXISTS sia
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE sia;

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS audit_log, app_user, pembayaran, krs, kelas,
                     mata_kuliah, dosen, mahasiswa;
SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- MASTER 1 : mahasiswa  (dari GA#1, diperluas)
--   * kolom umur dihapus (turunan dari tanggal_lahir)
--   * NIK & no HP disimpan terenkripsi AES-256-GCM oleh backend/generator
--   * nik_bidx = HMAC-SHA256(NIK) -> blind index agar NIK tetap UNIQUE
-- ---------------------------------------------------------------------
CREATE TABLE mahasiswa (
  nim            CHAR(10)      NOT NULL,
  nama           VARCHAR(60)   NOT NULL,
  email          VARCHAR(80)   NOT NULL,
  kota_asal      VARCHAR(30)   NOT NULL,
  tanggal_lahir  DATE          NOT NULL,
  prodi          VARCHAR(40)   NOT NULL,
  angkatan       SMALLINT      NOT NULL,
  ipk            DECIMAL(3,2)  NULL,               -- NULL = belum ada nilai
  status         VARCHAR(10)   NOT NULL DEFAULT 'AKTIF',
  nik_enc        VARBINARY(64) NOT NULL,           -- terenkripsi
  nik_bidx       BINARY(32)    NOT NULL,           -- HMAC untuk UNIQUE/lookup
  no_hp_enc      VARBINARY(64) NULL,               -- terenkripsi
  created_at     TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_mahasiswa PRIMARY KEY (nim),
  CONSTRAINT uq_mhs_email UNIQUE (email),
  CONSTRAINT uq_mhs_nik   UNIQUE (nik_bidx),
  CONSTRAINT ck_mhs_nim      CHECK (nim REGEXP '^[0-9]{10}$'),
  CONSTRAINT ck_mhs_prodi    CHECK (prodi IN ('Informatika','Sistem Informasi',
                               'Teknologi Informasi','Data Science','Rekayasa Perangkat Lunak')),
  CONSTRAINT ck_mhs_angkatan CHECK (angkatan BETWEEN 2000 AND 2100),
  CONSTRAINT ck_mhs_ipk      CHECK (ipk IS NULL OR ipk BETWEEN 0 AND 4),
  CONSTRAINT ck_mhs_status   CHECK (status IN ('AKTIF','CUTI','LULUS','DO'))
) ENGINE=InnoDB;
CREATE INDEX idx_mhs_kota_tgl  ON mahasiswa (kota_asal, tanggal_lahir); -- pengganti idx GA#1 (kota_asal, umur)
CREATE INDEX idx_mhs_nama      ON mahasiswa (nama);
CREATE INDEX idx_mhs_prodi_ang ON mahasiswa (prodi, angkatan);

-- ---------------------------------------------------------------------
-- MASTER 2 : dosen  (baru; hasil normalisasi kolom dosen_pengampu GA#1)
-- ---------------------------------------------------------------------
CREATE TABLE dosen (
  id_dosen   INT          NOT NULL AUTO_INCREMENT,
  nidn       CHAR(10)     NOT NULL,
  nama       VARCHAR(60)  NOT NULL,
  email      VARCHAR(80)  NOT NULL,
  prodi      VARCHAR(40)  NOT NULL,                 -- homebase
  jabatan    VARCHAR(20)  NOT NULL,
  no_hp_enc  VARBINARY(64) NULL,
  CONSTRAINT pk_dosen PRIMARY KEY (id_dosen),
  CONSTRAINT uq_dosen_nidn  UNIQUE (nidn),
  CONSTRAINT uq_dosen_email UNIQUE (email),
  CONSTRAINT ck_dosen_jabatan CHECK (jabatan IN ('Tenaga Pengajar','Asisten Ahli',
                                 'Lektor','Lektor Kepala','Guru Besar'))
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- MASTER 3 : mata_kuliah  (dari GA#1; dosen_pengampu -> FK koordinator)
-- ---------------------------------------------------------------------
CREATE TABLE mata_kuliah (
  kode_mk         VARCHAR(8)   NOT NULL,
  nama_mk         VARCHAR(80)  NOT NULL,
  sks             TINYINT      NOT NULL,
  semester        TINYINT      NOT NULL,           -- semester kurikulum 1..8
  prodi           VARCHAR(40)  NOT NULL,
  id_koordinator  INT          NULL,
  CONSTRAINT pk_mata_kuliah PRIMARY KEY (kode_mk),
  CONSTRAINT fk_mk_koordinator FOREIGN KEY (id_koordinator)
      REFERENCES dosen (id_dosen) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT ck_mk_sks      CHECK (sks BETWEEN 1 AND 6),
  CONSTRAINT ck_mk_semester CHECK (semester BETWEEN 1 AND 8)
) ENGINE=InnoDB;
CREATE INDEX idx_mk_prodi_sem ON mata_kuliah (prodi, semester);

-- ---------------------------------------------------------------------
-- MASTER 4 : kelas  (baru; kelas paralel per mata kuliah per semester)
--   terisi dijaga oleh transaksi KRS, tidak boleh < 0 atau > kuota
-- ---------------------------------------------------------------------
CREATE TABLE kelas (
  id_kelas    INT          NOT NULL AUTO_INCREMENT,
  kode_mk     VARCHAR(8)   NOT NULL,
  semester    VARCHAR(20)  NOT NULL,                -- mis. '2026/2027 Genap'
  nama_kelas  VARCHAR(4)   NOT NULL,                -- A, B, C, ...
  id_dosen    INT          NOT NULL,
  hari        VARCHAR(6)   NOT NULL,
  jam_mulai   TIME         NOT NULL,
  ruang       VARCHAR(10)  NOT NULL,
  kuota       SMALLINT     NOT NULL,
  terisi      SMALLINT     NOT NULL DEFAULT 0,
  CONSTRAINT pk_kelas PRIMARY KEY (id_kelas),
  CONSTRAINT uq_kelas UNIQUE (kode_mk, semester, nama_kelas),
  CONSTRAINT fk_kelas_mk    FOREIGN KEY (kode_mk)  REFERENCES mata_kuliah (kode_mk)
      ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_kelas_dosen FOREIGN KEY (id_dosen) REFERENCES dosen (id_dosen)
      ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT ck_kelas_semester CHECK (semester REGEXP '^[0-9]{4}/[0-9]{4} (Ganjil|Genap)$'),
  CONSTRAINT ck_kelas_hari     CHECK (hari IN ('Senin','Selasa','Rabu','Kamis','Jumat','Sabtu')),
  CONSTRAINT ck_kelas_kuota    CHECK (kuota BETWEEN 1 AND 200),
  CONSTRAINT ck_kelas_terisi   CHECK (terisi BETWEEN 0 AND kuota)
) ENGINE=InnoDB;
CREATE INDEX idx_kelas_semester ON kelas (semester, kode_mk);
CREATE INDEX idx_kelas_dosen    ON kelas (id_dosen, semester);

-- ---------------------------------------------------------------------
-- TRANSAKSI (TABEL BESAR, >= 1.000.000 baris) : krs
--   kode_mk & semester_ambil GA#1 kini diambil dari tabel kelas (3NF)
-- ---------------------------------------------------------------------
CREATE TABLE krs (
  id_krs         INT           NOT NULL AUTO_INCREMENT,
  nim            CHAR(10)      NOT NULL,
  id_kelas       INT           NOT NULL,
  status         VARCHAR(12)   NOT NULL DEFAULT 'AKTIF',
  nilai_angka    DECIMAL(4,1)  NULL,
  nilai_huruf    VARCHAR(2)    NULL,
  tanggal_ambil  DATETIME      NOT NULL,
  CONSTRAINT pk_krs PRIMARY KEY (id_krs),
  CONSTRAINT uq_krs_mhs_kelas UNIQUE (nim, id_kelas),
  CONSTRAINT fk_krs_mahasiswa FOREIGN KEY (nim)      REFERENCES mahasiswa (nim)
      ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_krs_kelas     FOREIGN KEY (id_kelas) REFERENCES kelas (id_kelas)
      ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT ck_krs_status CHECK (status IN ('AKTIF','LULUS','TIDAK_LULUS','BATAL')),
  CONSTRAINT ck_krs_angka  CHECK (nilai_angka IS NULL OR nilai_angka BETWEEN 0 AND 100),
  CONSTRAINT ck_krs_huruf  CHECK (nilai_huruf IS NULL OR nilai_huruf IN ('A','AB','B','C','D','E')),
  CONSTRAINT ck_krs_nilai_status CHECK (
       (status IN ('AKTIF','BATAL')        AND nilai_angka IS NULL     AND nilai_huruf IS NULL)
    OR (status IN ('LULUS','TIDAK_LULUS')  AND nilai_angka IS NOT NULL AND nilai_huruf IS NOT NULL))
) ENGINE=InnoDB;
-- uq_krs_mhs_kelas (nim, id_kelas) sekaligus melayani pencarian per NIM
CREATE INDEX idx_krs_kelas_nilai  ON krs (id_kelas, nilai_huruf, nilai_angka); -- laporan (covering)
CREATE INDEX idx_krs_huruf_angka  ON krs (nilai_huruf, nilai_angka);          -- index GA#1
CREATE INDEX idx_krs_tanggal      ON krs (tanggal_ambil);

-- ---------------------------------------------------------------------
-- TRANSAKSI 2 : pembayaran UKT per semester (>= 5.000 baris)
-- ---------------------------------------------------------------------
CREATE TABLE pembayaran (
  id_pembayaran  INT           NOT NULL AUTO_INCREMENT,
  nim            CHAR(10)      NOT NULL,
  semester       VARCHAR(20)   NOT NULL,
  nominal        DECIMAL(12,2) NOT NULL,
  status         VARCHAR(6)    NOT NULL,
  metode         VARCHAR(12)   NULL,
  tanggal_bayar  DATETIME      NULL,
  CONSTRAINT pk_pembayaran PRIMARY KEY (id_pembayaran),
  CONSTRAINT uq_bayar_mhs_sem UNIQUE (nim, semester),
  CONSTRAINT fk_bayar_mahasiswa FOREIGN KEY (nim) REFERENCES mahasiswa (nim)
      ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT ck_bayar_nominal CHECK (nominal > 0),
  CONSTRAINT ck_bayar_status  CHECK (status IN ('LUNAS','BELUM')),
  CONSTRAINT ck_bayar_lunas   CHECK ((status = 'LUNAS' AND tanggal_bayar IS NOT NULL AND metode IS NOT NULL)
                                  OR (status = 'BELUM' AND tanggal_bayar IS NULL))
) ENGINE=InnoDB;
CREATE INDEX idx_bayar_sem_status ON pembayaran (semester, status);

-- ---------------------------------------------------------------------
-- Akun aplikasi (login web). Password di-hash bcrypt (cost 10).
-- ---------------------------------------------------------------------
CREATE TABLE app_user (
  id_user        INT          NOT NULL AUTO_INCREMENT,
  username       VARCHAR(30)  NOT NULL,
  password_hash  CHAR(60)     NOT NULL,
  role           VARCHAR(10)  NOT NULL,
  nim            CHAR(10)     NULL,
  id_dosen       INT          NULL,
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  last_login     DATETIME     NULL,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_app_user PRIMARY KEY (id_user),
  CONSTRAINT uq_user_username UNIQUE (username),
  CONSTRAINT uq_user_nim      UNIQUE (nim),
  CONSTRAINT uq_user_dosen    UNIQUE (id_dosen),
  -- RESTRICT: MySQL melarang kolom FK ber-aksi CASCADE dipakai di CHECK ck_user_link
  CONSTRAINT fk_user_mhs   FOREIGN KEY (nim)      REFERENCES mahasiswa (nim)
      ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_user_dosen FOREIGN KEY (id_dosen) REFERENCES dosen (id_dosen)
      ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT ck_user_role CHECK (role IN ('admin','dosen','mahasiswa','pimpinan')),
  CONSTRAINT ck_user_hash CHECK (password_hash LIKE '$2_$%'),       -- wajib format bcrypt
  CONSTRAINT ck_user_link CHECK (
       (role = 'mahasiswa' AND nim IS NOT NULL AND id_dosen IS NULL)
    OR (role = 'dosen'     AND id_dosen IS NOT NULL AND nim IS NULL)
    OR (role IN ('admin','pimpinan') AND nim IS NULL AND id_dosen IS NULL))
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- Audit log (diisi oleh TRIGGER, lihat 02_objects.sql)
-- ---------------------------------------------------------------------
CREATE TABLE audit_log (
  id_log      BIGINT       NOT NULL AUTO_INCREMENT,
  waktu       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  db_user     VARCHAR(100) NOT NULL,          -- akun MySQL klien (USER())
  app_user    VARCHAR(30)  NULL,              -- pengguna aplikasi (@app_user)
  tabel       VARCHAR(30)  NOT NULL,
  aksi        VARCHAR(6)   NOT NULL,
  pk          VARCHAR(40)  NOT NULL,
  data_lama   JSON         NULL,
  data_baru   JSON         NULL,
  CONSTRAINT pk_audit_log PRIMARY KEY (id_log),
  CONSTRAINT ck_audit_aksi CHECK (aksi IN ('INSERT','UPDATE','DELETE'))
) ENGINE=InnoDB;
CREATE INDEX idx_audit_tabel_waktu ON audit_log (tabel, waktu);
