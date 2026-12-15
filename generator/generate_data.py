#!/usr/bin/env python3
"""
Generator data SIA-KRS (Tugas Besar SBD - Kelompok 6)

Sumber awal : data Group Assignment #1 (db/ga1/*.sql)
              - 300 mata kuliah, 10.000 mahasiswa angkatan 2018-2024, 59 dosen pengampu
Hasil       : mahasiswa (~21 rb), dosen (250), mata_kuliah (300), kelas (~25 rb),
              krs (>= 1.000.000), pembayaran (~150 rb), app_user (~21 rb)

Cara kerja  : 1) jalankan ulang db/init/01_schema.sql (tabel kosong)
              2) bangkitkan data di memori dengan simulasi perjalanan studi tiap
                 mahasiswa (kurikulum per semester, nilai, mengulang, cuti, DO, lulus)
              3) tulis ke file TSV lalu LOAD DATA LOCAL INFILE (cepat)
              4) jalankan db/init/02_objects.sql (view, function, trigger audit)
              5) cetak COUNT(*), ukuran tabel, dan waktu proses

Variabel lingkungan: DB_HOST, DB_PORT, MYSQL_ROOT_PASSWORD, DATA_ENC_KEY, BIDX_KEY
"""
import argparse, base64, csv, hashlib, hmac, math, os, random, re, sys, tempfile, time
from collections import defaultdict
from datetime import date, datetime, timedelta
from multiprocessing import Pool

import bcrypt
import pymysql
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from faker import Faker

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GA1_DIR = os.path.join(ROOT, "db", "ga1")
INIT_DIR = os.path.join(ROOT, "db", "init")

PRODI = ["Informatika", "Sistem Informasi", "Teknologi Informasi", "Data Science",
         "Rekayasa Perangkat Lunak"]
# peminat prodi untuk mahasiswa baru (tidak seragam)
PRODI_BOBOT_BARU = [0.31, 0.22, 0.14, 0.21, 0.12]
# tambahan mahasiswa per angkatan di atas data GA#1 (tren jumlah mahasiswa naik)
TAMBAHAN_ANGKATAN = {2018: 200, 2019: 500, 2020: 700, 2021: 1000, 2022: 1300,
                     2023: 1500, 2024: 1700, 2025: 2900, 2026: 3000}

TAHUN_AWAL, TAHUN_AKHIR = 2018, 2026
SEMESTERS = []
for y in range(TAHUN_AWAL, TAHUN_AKHIR + 1):
    SEMESTERS += [f"{y}/{y+1} Ganjil", f"{y}/{y+1} Genap"]
IDX_BERJALAN = SEMESTERS.index("2026/2027 Ganjil")   # sedang berjalan, nilai belum keluar
IDX_PENDAFTARAN = SEMESTERS.index("2026/2027 Genap") # periode pengisian KRS dibuka
HARI_INI = datetime(2026, 12, 10, 0, 0)

HURUF_BOBOT = {"A": 4.0, "AB": 3.5, "B": 3.0, "C": 2.0, "D": 1.0, "E": 0.0}
HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"]
HARI_BOBOT = [22, 22, 21, 20, 13, 2]
JAM = ["07:30:00", "09:30:00", "10:30:00", "12:30:00", "13:30:00", "15:30:00", "18:30:00"]
JAM_BOBOT = [16, 22, 12, 10, 20, 15, 5]
GEDUNG = ["GKU", "TULT", "FIF", "DLH"]
JABATAN = ["Tenaga Pengajar", "Asisten Ahli", "Lektor", "Lektor Kepala", "Guru Besar"]
JABATAN_BOBOT = [15, 35, 30, 15, 5]
GELAR = ["S.Kom., M.Kom.", "S.T., M.T.", "S.Kom., M.T.", "S.Si., M.Kom.", "S.T., M.Sc.", "S.Kom., M.Cs."]
UKT = [5_000_000, 7_500_000, 9_000_000, 10_500_000, 12_500_000]
UKT_BOBOT = [10, 25, 30, 22, 13]
METODE = ["VA BNI", "VA Mandiri", "VA BRI", "VA BSI", "Teller"]
METODE_BOBOT = [34, 27, 22, 12, 5]
PREFIX_HP = ["0812", "0813", "0821", "0822", "0852", "0857", "0878", "0896", "0838"]
KODE_WILAYAH = {  # kode provinsi+kabupaten fiktif-realistis untuk NIK
    "Bandung": "3273", "Jakarta": "3171", "Surabaya": "3578", "Medan": "1275", "Bekasi": "3275",
    "Semarang": "3374", "Malang": "3573", "Yogyakarta": "3471", "Bogor": "3271", "Depok": "3276",
    "Palembang": "1671", "Makassar": "7371", "Denpasar": "5171", "Tangerang": "3671",
    "Sukabumi": "3272", "Pontianak": "6171", "Balikpapan": "6471", "Solo": "3372", "Garut": "3205",
    "Pekanbaru": "1471", "Cirebon": "3274", "Manado": "7171", "Padang": "1371", "Cimahi": "3277",
    "Tasikmalaya": "3278"}


def log(msg):
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


# ---------------------------------------------------------------------------
# Kriptografi (kunci dari environment variable, TIDAK ditulis di kode)
# ---------------------------------------------------------------------------
def load_key(name):
    v = os.environ.get(name)
    if not v:
        sys.exit(f"ERROR: environment variable {name} belum di-set (lihat .env.example)")
    k = base64.b64decode(v)
    if len(k) != 32:
        sys.exit(f"ERROR: {name} harus 32 byte (base64)")
    return k


class Crypto:
    def __init__(self, enc_key, bidx_key, rnd):
        self.aes = AESGCM(enc_key)
        self.bidx_key = bidx_key
        self.rnd = rnd

    def enc(self, text):
        iv = os.urandom(12)                                   # IV acak, tidak boleh dipakai ulang
        return iv + self.aes.encrypt(iv, text.encode(), None)  # iv | ciphertext | tag

    def bidx(self, text):
        return hmac.new(self.bidx_key, text.encode(), hashlib.sha256).digest()


# ---------------------------------------------------------------------------
# Membaca data GA#1
# ---------------------------------------------------------------------------
def read_ga1():
    mk_re = re.compile(r"\('(MK\d+)','([^']*)',(\d+),(\d+),'([^']*)','([^']*)'\)")
    mhs_re = re.compile(r"\('(\d{10})','([^']*)','([^']*)','(\d{4}-\d\d-\d\d)',(\d+),'([^']*)',(\d{4}),([\d.]+)\)")
    with open(os.path.join(GA1_DIR, "1_mata_kuliah.sql"), encoding="utf-8") as f:
        mk = [dict(kode_mk=m[0], nama_mk=m[1], sks=int(m[2]), semester=int(m[3]), prodi=m[4],
                   dosen=m[5]) for m in mk_re.findall(f.read())]
    with open(os.path.join(GA1_DIR, "2_mahasiswa.sql"), encoding="utf-8") as f:
        mhs = [dict(nim=m[0], nama=m[1], kota_asal=m[2], tanggal_lahir=date.fromisoformat(m[3]),
                    prodi=m[5], angkatan=int(m[6]), ipk_awal=float(m[7]))
               for m in mhs_re.findall(f.read())]
    return mk, mhs


# ---------------------------------------------------------------------------
# Eksekusi file .sql yang memakai DELIMITER (tanpa butuh klien mysql)
# ---------------------------------------------------------------------------
def run_sql_file(conn, path):
    delim = ";"
    buf = []
    with open(path, encoding="utf-8") as f:
        lines = f.read().splitlines()
    stmts = []
    for line in lines:
        s = line.strip()
        if s.upper().startswith("DELIMITER "):
            delim = s.split()[1]
            continue
        if not buf and (s.startswith("--") or not s):
            continue
        buf.append(line)
        s = re.sub(r"\s+--\s.*$", "", s)                  # buang komentar di akhir baris
        if s.endswith(delim):
            stmt = "\n".join(buf)
            stmt = stmt[: stmt.rstrip().rfind(delim)]
            stmts.append(stmt)
            buf = []
    with conn.cursor() as cur:
        for st in stmts:
            if st.strip():
                cur.execute(st)
    conn.commit()


# ---------------------------------------------------------------------------
# Hash password paralel (bcrypt)
# ---------------------------------------------------------------------------
_ROUNDS = 10


def _init_pool(rounds):
    global _ROUNDS
    _ROUNDS = rounds


def _hash(pw):
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt(_ROUNDS)).decode()


# ---------------------------------------------------------------------------
# Utilitas waktu
# ---------------------------------------------------------------------------
def window_krs(idx):
    """Rentang tanggal pengisian KRS untuk semester ke-idx."""
    y = TAHUN_AWAL + idx // 2
    if idx % 2 == 0:  # Ganjil: akhir Juli - pertengahan Agustus
        return datetime(y, 7, 25, 8), datetime(y, 8, 20, 22)
    return datetime(y, 12, 1, 8), datetime(y, 12, 20, 22)  # Genap: Desember


def rand_dt(rnd, a, b):
    t = a + timedelta(seconds=rnd.randint(0, int((b - a).total_seconds())))
    # jam sibuk: dorong ke 08.00-23.00
    if t.hour < 7:
        t = t.replace(hour=rnd.randint(8, 22))
    return t


def nilai_huruf(x):
    return "A" if x >= 85 else "AB" if x >= 75 else "B" if x >= 65 else "C" if x >= 55 else "D" if x >= 40 else "E"


# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(description="Generator data SIA-KRS")
    ap.add_argument("--seed", type=int, default=20261210)
    ap.add_argument("--bcrypt-rounds", type=int, default=10)
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 2)
    ap.add_argument("--min-krs", type=int, default=1_000_000)
    ap.add_argument("--out", default=os.path.join(ROOT, "generator", "output"))
    args = ap.parse_args()

    t_total = time.time()
    rnd = random.Random(args.seed)
    Faker.seed(args.seed)
    fake = Faker("id_ID")
    crypto = Crypto(load_key("DATA_ENC_KEY"), load_key("BIDX_KEY"), rnd)
    os.makedirs(args.out, exist_ok=True)
    timing = {}

    # ------------------------------------------------------------------ GA#1
    t = time.time()
    mk_list, mhs_ga1 = read_ga1()
    log(f"GA#1: {len(mk_list)} mata kuliah, {len(mhs_ga1)} mahasiswa")
    mk_by = {m["kode_mk"]: m for m in mk_list}
    kurikulum = defaultdict(list)  # (prodi, semester) -> [kode_mk]
    for m in mk_list:
        kurikulum[(m["prodi"], m["semester"])].append(m["kode_mk"])
    # tingkat kesulitan mata kuliah (memengaruhi distribusi nilai)
    kesulitan = {m["kode_mk"]: rnd.gauss(0, 4) for m in mk_list}
    for m in mk_list:
        if any(w in m["nama_mk"] for w in ("Matematika", "Statistika", "Algoritma", "Machine Learning")):
            kesulitan[m["kode_mk"]] -= 4

    # ------------------------------------------------------------------ DOSEN
    nama_dosen_ga1 = sorted({m["dosen"] for m in mk_list})
    dosen = []
    used_nidn, used_email = set(), set()

    def new_nidn():
        while True:
            n = "04" + "".join(rnd.choice("0123456789") for _ in range(8))
            if n not in used_nidn:
                used_nidn.add(n)
                return n

    def email_dosen(nama):
        base = re.sub(r"[^a-z]+", ".", nama.lower().replace("dr. ", "").split(",")[0]).strip(".")
        e, i = f"{base}@dosen.univ-fiktif.ac.id", 1
        while e in used_email:
            i += 1
            e = f"{base}{i}@dosen.univ-fiktif.ac.id"
        used_email.add(e)
        return e

    for nama in nama_dosen_ga1:  # 59 dosen dari GA#1, homebase = prodi terbanyak yang diampu
        cnt = defaultdict(int)
        for m in mk_list:
            if m["dosen"] == nama:
                cnt[m["prodi"]] += 1
        dosen.append(dict(nama=nama, prodi=max(cnt, key=cnt.get)))
    while len(dosen) < 250:
        nm = fake.name()
        nm = re.sub(r"^(Dr\.|Ir\.|Drs\.|Hj\.|H\.|Prof\.)\s*", "", nm)
        nm = re.sub(r",.*$", "", nm)
        gelar = rnd.choice(GELAR)
        if rnd.random() < 0.25:
            nm = "Dr. " + nm
        dosen.append(dict(nama=f"{nm}, {gelar}"[:60], prodi=rnd.choices(PRODI, [30, 22, 16, 20, 12])[0]))
    for i, d in enumerate(dosen, start=1):
        d["id_dosen"] = i
        d["nidn"] = new_nidn()
        d["email"] = email_dosen(d["nama"])
        d["jabatan"] = rnd.choices(JABATAN, JABATAN_BOBOT)[0]
        if d["nama"].startswith("Dr.") and d["jabatan"] in ("Tenaga Pengajar", "Asisten Ahli"):
            d["jabatan"] = "Lektor"
        d["hp"] = rnd.choice(PREFIX_HP) + "".join(rnd.choice("0123456789") for _ in range(rnd.choice([7, 8])))
    id_dosen_by_nama = {d["nama"]: d["id_dosen"] for d in dosen}
    dosen_by_prodi = defaultdict(list)
    for d in dosen:
        dosen_by_prodi[d["prodi"]].append(d["id_dosen"])
    for m in mk_list:
        m["id_koordinator"] = id_dosen_by_nama[m["dosen"]]

    # ------------------------------------------------------------------ MAHASISWA
    kota = [k for k in KODE_WILAYAH]
    # bobot kota mengikuti distribusi GA#1
    kota_cnt = defaultdict(int)
    for m in mhs_ga1:
        kota_cnt[m["kota_asal"]] += 1
    kota_bobot = [kota_cnt[k] for k in kota]
    mahasiswa = []
    seq_per_ang = defaultdict(int)
    for m in mhs_ga1:
        m["sumber"] = "GA1"
        mahasiswa.append(m)
        seq_per_ang[m["angkatan"]] = max(seq_per_ang[m["angkatan"]], int(m["nim"][6:]))
    for ang, tambah in TAMBAHAN_ANGKATAN.items():
        for _ in range(tambah):
            seq_per_ang[ang] += 1
            nama = re.sub(r"^(Dr\.|Ir\.|Drs\.|Hj\.|H\.|Prof\.)\s*", "", fake.name())
            nama = re.sub(r",.*$", "", nama)[:60]
            umur_masuk = rnd.choices([17, 18, 19, 20], [20, 55, 20, 5])[0]
            lahir = date(ang - umur_masuk, 1, 1) + timedelta(days=rnd.randint(0, 364))
            mahasiswa.append(dict(
                nim=f"1103{ang % 100:02d}{seq_per_ang[ang]:04d}", nama=nama,
                kota_asal=rnd.choices(kota, kota_bobot)[0], tanggal_lahir=lahir,
                prodi=rnd.choices(PRODI, PRODI_BOBOT_BARU)[0], angkatan=ang,
                ipk_awal=min(4.0, max(2.0, rnd.gauss(3.05, 0.45))), sumber="BARU"))
    log(f"mahasiswa: {len(mahasiswa)} (GA#1 {len(mhs_ga1)} + baru {len(mahasiswa) - len(mhs_ga1)})")

    # ------------------------------------------------------------------ SIMULASI STUDI
    # permintaan[(idx, kode_mk)] = list of (nim, status, nilai_angka, tanggal)
    permintaan = defaultdict(list)
    pembayaran = []
    nik_seq = 0
    for m in mahasiswa:
        mu = 45 + m["ipk_awal"] * 10 + rnd.gauss(0, 2)         # kemampuan
        ukt = rnd.choices(UKT, UKT_BOBOT)[0]
        start = 2 * (m["angkatan"] - TAHUN_AWAL)
        level = 1
        backlog = []                                         # (kode_mk) yang harus diulang/tertunda
        lulus_mk = set()
        status = "AKTIF"
        idx = start
        akan_daftar = rnd.random() < 0.36                    # sudah isi KRS Genap 2026/2027?
        lunas_genap = akan_daftar or rnd.random() < 0.70
        while idx <= IDX_PENDAFTARAN:
            # drop out / cuti (keputusan dibuat sebelum semester berjalan)
            if idx < IDX_PENDAFTARAN and level > 1 and rnd.random() < 0.006:
                status = "DO"
                break
            if idx + 2 <= IDX_BERJALAN and level > 1 and rnd.random() < 0.012:
                idx += 2                                     # cuti satu tahun (paritas tetap)
                continue
            if idx == IDX_BERJALAN and level > 1 and rnd.random() < 0.015:
                status = "CUTI"                              # sedang cuti semester ini
                break
            parity = idx % 2                                 # 0 = Ganjil, 1 = Genap
            ambil = []
            max_sks = 20 if level == 1 else (24 if mu >= 72 else 21)
            sks = 0
            kandidat = [k for k in backlog if (mk_by[k]["semester"] % 2 == 1) == (parity == 0)]
            if level <= 8:
                baru = kurikulum[(m["prodi"], level)][:]
                rnd.shuffle(baru)
                kandidat = kandidat + baru
            elif not kandidat:
                status = "LULUS"
                break
            sisa = []
            for k in kandidat:
                if k in ambil or k in lulus_mk:
                    continue
                if sks + mk_by[k]["sks"] <= max_sks:
                    ambil.append(k)
                    sks += mk_by[k]["sks"]
                else:
                    sisa.append(k)
            backlog = [k for k in backlog if k not in ambil] + [k for k in sisa if k not in backlog]
            if level > 14:
                status = "DO"
                break
            a, b = window_krs(idx)
            if idx == IDX_PENDAFTARAN:
                b = HARI_INI - timedelta(minutes=1)
            # pembayaran UKT semester ini
            t_krs0 = rand_dt(rnd, a, b)
            if idx == IDX_PENDAFTARAN:
                if lunas_genap:
                    tb = t_krs0 - timedelta(days=rnd.randint(1, 20), minutes=rnd.randint(0, 900))
                    pembayaran.append((m["nim"], SEMESTERS[idx], ukt, "LUNAS", rnd.choices(METODE, METODE_BOBOT)[0], tb))
                else:
                    pembayaran.append((m["nim"], SEMESTERS[idx], ukt, "BELUM", None, None))
            else:
                tb = t_krs0 - timedelta(days=rnd.randint(1, 25), minutes=rnd.randint(0, 900))
                pembayaran.append((m["nim"], SEMESTERS[idx], ukt, "LUNAS", rnd.choices(METODE, METODE_BOBOT)[0], tb))
            for k in ambil:
                t_krs = t_krs0 + timedelta(seconds=rnd.randint(0, 600))
                if idx == IDX_PENDAFTARAN:
                    permintaan[(idx, k)].append((m["nim"], "AKTIF" if akan_daftar else None, None, t_krs))
                    continue
                if idx == IDX_BERJALAN:
                    st = "BATAL" if rnd.random() < 0.012 else "AKTIF"
                    permintaan[(idx, k)].append((m["nim"], st, None, t_krs))
                    if st == "BATAL":
                        backlog.append(k)
                    continue
                if rnd.random() < 0.012:
                    permintaan[(idx, k)].append((m["nim"], "BATAL", None, t_krs))
                    backlog.append(k)
                    continue
                x = rnd.gauss(mu + kesulitan[k], 11)
                if rnd.random() < 0.015:
                    x -= 35                                  # tidak ikut ujian
                x = round(min(100.0, max(5.0, x)), 1)
                h = nilai_huruf(x)
                st = "LULUS" if x >= 55 else "TIDAK_LULUS"
                permintaan[(idx, k)].append((m["nim"], st, x, t_krs))
                if st == "LULUS":
                    lulus_mk.add(k)
                elif h == "E" or rnd.random() < 0.6:
                    backlog.append(k)                        # mengulang
            idx += 1
            level += 1
        m["status"] = status
        m["daftar_genap"] = akan_daftar and status == "AKTIF"
        m["ukt"] = ukt
        nik_seq += 1
        tl = m["tanggal_lahir"]
        m["nik"] = f"{KODE_WILAYAH[m['kota_asal']]}{rnd.randint(1, 40):02d}{tl:%d%m%y}{nik_seq % 10000:04d}"
        m["hp"] = rnd.choice(PREFIX_HP) + "".join(rnd.choice("0123456789") for _ in range(rnd.choice([7, 8])))
    # pastikan NIK unik (sangat jarang bentrok, tapi tetap dicek)
    seen = set()
    for m in mahasiswa:
        while m["nik"] in seen:
            m["nik"] = m["nik"][:12] + f"{rnd.randint(0, 9999):04d}"
        seen.add(m["nik"])
    timing["simulasi studi"] = time.time() - t
    log(f"simulasi selesai, permintaan kelas = {sum(len(v) for v in permintaan.values()):,}")

    # ------------------------------------------------------------------ KELAS & KRS
    t = time.time()
    kelas, krs = [], []
    id_kelas = 0
    for (idx, kode), daftar in sorted(permintaan.items()):
        kuota = rnd.choices([35, 40, 45, 50], [15, 35, 30, 20])[0]
        n = len(daftar)
        if idx == IDX_PENDAFTARAN:
            n_kelas = max(1, math.ceil(n * 1.10 / kuota))     # kapasitas cadangan 10%
        else:
            n_kelas = max(1, math.ceil(n / (kuota * 0.95)))
        rnd.shuffle(daftar)
        mk = mk_by[kode]
        ids = []
        for j in range(n_kelas):
            id_kelas += 1
            if j == 0:
                dsn = mk["id_koordinator"]
            else:
                pool = dosen_by_prodi[mk["prodi"]]
                dsn = pool[min(len(pool) - 1, int(rnd.paretovariate(1.6)) - 1 + rnd.randrange(len(pool)) // 3)]
            kelas.append(dict(id_kelas=id_kelas, kode_mk=kode, semester=SEMESTERS[idx],
                              nama_kelas=chr(65 + j) if j < 26 else f"A{j - 25}", id_dosen=dsn,
                              hari=rnd.choices(HARI, HARI_BOBOT)[0], jam=rnd.choices(JAM, JAM_BOBOT)[0],
                              ruang=f"{rnd.choice(GEDUNG)}-{rnd.randint(1, 7)}{rnd.randint(1, 20):02d}",
                              kuota=kuota, terisi=0))
            ids.append(len(kelas) - 1)
        for i, (nim, st, x, tgl) in enumerate(daftar):
            kk = kelas[ids[i % n_kelas]]
            if st is None:
                continue                                     # belum mendaftar
            if st != "BATAL":
                kk["terisi"] += 1
            krs.append((nim, kk["id_kelas"], st, x, nilai_huruf(x) if x is not None else None, tgl))
    krs.sort(key=lambda r: r[5])                             # id_krs urut kronologis
    timing["pembentukan kelas & krs"] = time.time() - t
    log(f"kelas: {len(kelas):,}  krs: {len(krs):,}  pembayaran: {len(pembayaran):,}")
    if len(krs) < args.min_krs:
        sys.exit(f"ERROR: krs hanya {len(krs):,} < {args.min_krs:,}. Naikkan TAMBAHAN_ANGKATAN.")

    # IPK dari nilai terbaik per mata kuliah
    best = {}
    for nim, idk, st, x, h, tgl in krs:
        if h is None:
            continue
        kode = kelas[idk - 1]["kode_mk"]
        b = HURUF_BOBOT[h]
        if b > best.get((nim, kode), -1):
            best[(nim, kode)] = b
    tot = defaultdict(lambda: [0.0, 0])
    for (nim, kode), b in best.items():
        s = mk_by[kode]["sks"]
        tot[nim][0] += b * s
        tot[nim][1] += s
    for m in mahasiswa:
        q, s = tot.get(m["nim"], (0, 0))
        m["ipk"] = round(q / s, 2) if s else None

    # ------------------------------------------------------------------ AKUN APLIKASI
    t = time.time()
    akun = [("admin", "Admin#2026", "admin", None, None)]
    akun += [(f"baa{i:02d}", f"Baa#2026{i:02d}", "admin", None, None) for i in range(1, 21)]
    akun += [(u, "Pimpinan#2026", "pimpinan", None, None) for u in
             ("dekan", "wadek1", "kaprodi_if", "kaprodi_si", "kaprodi_ti", "kaprodi_ds", "kaprodi_rpl")]
    akun += [(d["nidn"], f"Dosen@{d['nidn'][-4:]}", "dosen", None, d["id_dosen"]) for d in dosen]
    akun += [(m["nim"], m["tanggal_lahir"].strftime("%d%m%Y"), "mahasiswa", m["nim"], None) for m in mahasiswa]
    log(f"hash bcrypt {len(akun):,} akun (cost {args.bcrypt_rounds}, {args.workers} proses)...")
    with Pool(args.workers, initializer=_init_pool, initargs=(args.bcrypt_rounds,)) as pool:
        hashes = pool.map(_hash, [a[1] for a in akun], chunksize=200)
    timing["hash password (bcrypt)"] = time.time() - t

    # ------------------------------------------------------------------ TULIS TSV
    t = time.time()
    tmp = tempfile.mkdtemp(prefix="sia_gen_")

    def esc(v):
        if v is None:
            return "\\N"                                    # penanda NULL untuk LOAD DATA
        return str(v).replace("\\", "\\\\").replace("\t", " ").replace("\n", " ")

    expected = {}

    def write(name, rows):
        p = os.path.join(tmp, name + ".tsv")
        n = 0
        with open(p, "w", encoding="utf-8", newline="") as f:
            for r in rows:
                f.write("\t".join(esc(x) for x in r) + "\n")
                n += 1
        expected[name] = n
        return p

    files = {
        "dosen": write("dosen", ((d["id_dosen"], d["nidn"], d["nama"], d["email"], d["prodi"], d["jabatan"],
                                  crypto.enc(d["hp"]).hex()) for d in dosen)),
        "mata_kuliah": write("mata_kuliah", ((m["kode_mk"], m["nama_mk"], m["sks"], m["semester"], m["prodi"],
                                              m["id_koordinator"]) for m in mk_list)),
        "mahasiswa": write("mahasiswa", ((m["nim"], m["nama"], f"{m['nim']}@student.univ-fiktif.ac.id",
                                          m["kota_asal"], m["tanggal_lahir"].isoformat(), m["prodi"], m["angkatan"],
                                          None if m["ipk"] is None else f"{m['ipk']:.2f}", m["status"],
                                          crypto.enc(m["nik"]).hex(), crypto.bidx(m["nik"]).hex(),
                                          crypto.enc(m["hp"]).hex()) for m in mahasiswa)),
        "kelas": write("kelas", ((k["id_kelas"], k["kode_mk"], k["semester"], k["nama_kelas"], k["id_dosen"],
                                  k["hari"], k["jam"], k["ruang"], k["kuota"], k["terisi"]) for k in kelas)),
        "krs": write("krs", ((i, r[0], r[1], r[2], None if r[3] is None else f"{r[3]:.1f}", r[4],
                              r[5].strftime("%Y-%m-%d %H:%M:%S")) for i, r in enumerate(krs, start=1))),
        "pembayaran": write("pembayaran", ((i, p[0], p[1], p[2], p[3], p[4],
                                            None if p[5] is None else p[5].strftime("%Y-%m-%d %H:%M:%S"))
                                           for i, p in enumerate(pembayaran, start=1))),
        "app_user": write("app_user", ((i, a[0], h, a[2], a[3], a[4]) for i, (a, h) in
                                       enumerate(zip(akun, hashes), start=1))),
    }
    timing["tulis file TSV"] = time.time() - t

    # ------------------------------------------------------------------ LOAD KE MYSQL
    conn = pymysql.connect(host=os.environ.get("DB_HOST", "127.0.0.1"), port=int(os.environ.get("DB_PORT", 3306)),
                           user=os.environ.get("DB_ROOT_USER", "root"),
                           password=os.environ.get("MYSQL_ROOT_PASSWORD", ""),
                           charset="utf8mb4", local_infile=True, autocommit=True)
    t = time.time()
    log("membuat ulang schema (01_schema.sql)...")
    run_sql_file(conn, os.path.join(INIT_DIR, "01_schema.sql"))
    conn.select_db("sia")
    timing["create schema"] = time.time() - t

    load_cols = {
        "dosen": "(id_dosen,nidn,nama,email,prodi,jabatan,@hp) SET no_hp_enc=UNHEX(@hp)",
        "mata_kuliah": "(kode_mk,nama_mk,sks,semester,prodi,id_koordinator)",
        "mahasiswa": "(nim,nama,email,kota_asal,tanggal_lahir,prodi,angkatan,ipk,status,@nik,@bidx,@hp) "
                     "SET nik_enc=UNHEX(@nik), nik_bidx=UNHEX(@bidx), no_hp_enc=UNHEX(@hp)",
        "kelas": "(id_kelas,kode_mk,semester,nama_kelas,id_dosen,hari,jam_mulai,ruang,kuota,terisi)",
        "krs": "(id_krs,nim,id_kelas,status,nilai_angka,nilai_huruf,tanggal_ambil)",
        "pembayaran": "(id_pembayaran,nim,semester,nominal,status,metode,tanggal_bayar)",
        "app_user": "(id_user,username,password_hash,role,nim,id_dosen)",
    }
    with conn.cursor() as cur:
        cur.execute("SELECT @@GLOBAL.local_infile")
        prev_infile = cur.fetchone()[0]
        cur.execute("SET GLOBAL local_infile = 1")          # hanya selama proses load
        cur.execute("SET SESSION unique_checks = 0")
        try:
            for tbl in ["dosen", "mata_kuliah", "mahasiswa", "kelas", "krs", "pembayaran", "app_user"]:
                t1 = time.time()
                cur.execute(f"LOAD DATA LOCAL INFILE %s INTO TABLE {tbl} CHARACTER SET utf8mb4 "
                            f"FIELDS TERMINATED BY '\\t' ESCAPED BY '\\\\' LINES TERMINATED BY '\\n' "
                            f"{load_cols[tbl]}", (files[tbl],))
                timing[f"LOAD DATA {tbl}"] = time.time() - t1
                cur.execute("SHOW WARNINGS LIMIT 5")
                warns = cur.fetchall()
                cur.execute(f"SELECT COUNT(*) FROM {tbl}")
                got = cur.fetchone()[0]
                if got != expected[tbl] or warns:
                    sys.exit(f"ERROR: {tbl} dimuat {got:,} dari {expected[tbl]:,} baris. Peringatan: {warns}")
                log(f"  {tbl:<12} {got:>10,} baris  {time.time() - t1:6.1f} dtk")
        finally:
            cur.execute("SET SESSION unique_checks = 1")
            cur.execute(f"SET GLOBAL local_infile = {int(prev_infile)}")
        t1 = time.time()
        run_sql_file(conn, os.path.join(INIT_DIR, "02_objects.sql"))
        timing["view, function, trigger"] = time.time() - t1
        for tbl in ["mahasiswa", "dosen", "mata_kuliah", "kelas", "krs", "pembayaran", "app_user", "audit_log"]:
            cur.execute(f"ANALYZE TABLE {tbl}")
            cur.fetchall()

        # ----------------------------------------------------- RINGKASAN (bukti Tahap 2)
        lines = []
        total = time.time() - t_total
        lines.append(f"Waktu generate: {datetime.now():%Y-%m-%d %H:%M:%S}  seed={args.seed}  "
                     f"bcrypt_cost={args.bcrypt_rounds}")
        lines.append("\nWaktu proses per tahap (detik):")
        for k, v in timing.items():
            lines.append(f"  {k:<28} {v:8.1f}")
        lines.append(f"  {'TOTAL':<28} {total:8.1f}")
        lines.append("\nSELECT COUNT(*) tiap tabel:")
        for tbl in ["mahasiswa", "dosen", "mata_kuliah", "kelas", "krs", "pembayaran", "app_user", "audit_log"]:
            cur.execute(f"SELECT COUNT(*) FROM {tbl}")
            lines.append(f"  {tbl:<12} {cur.fetchone()[0]:>12,}")
        lines.append("\nUkuran tabel (information_schema.TABLES):")
        cur.execute("""SELECT table_name, table_rows, ROUND(data_length/1048576,2), ROUND(index_length/1048576,2),
                              ROUND((data_length+index_length)/1048576,2)
                       FROM information_schema.TABLES WHERE table_schema='sia' AND table_type='BASE TABLE'
                       ORDER BY data_length+index_length DESC""")
        lines.append(f"  {'tabel':<12} {'table_rows':>11} {'data_MB':>9} {'index_MB':>9} {'total_MB':>9}")
        for r in cur.fetchall():
            lines.append(f"  {r[0]:<12} {r[1]:>11,} {r[2]:>9} {r[3]:>9} {r[4]:>9}")
        lines.append("\nCek integritas (harus 0 semua):")
        checks = {
            "krs yatim (nim)": "SELECT COUNT(*) FROM krs r LEFT JOIN mahasiswa m ON m.nim=r.nim WHERE m.nim IS NULL",
            "krs yatim (kelas)": "SELECT COUNT(*) FROM krs r LEFT JOIN kelas k ON k.id_kelas=r.id_kelas WHERE k.id_kelas IS NULL",
            "kelas terisi != jumlah krs": """SELECT COUNT(*) FROM kelas k LEFT JOIN (SELECT id_kelas, COUNT(*) c FROM krs
                     WHERE status<>'BATAL' GROUP BY id_kelas) x ON x.id_kelas=k.id_kelas WHERE k.terisi<>COALESCE(x.c,0)""",
            "kelas terisi > kuota": "SELECT COUNT(*) FROM kelas WHERE terisi > kuota",
        }
        for k, q in checks.items():
            cur.execute(q)
            lines.append(f"  {k:<28} {cur.fetchone()[0]}")
        lines.append("\nDistribusi nilai_huruf pada krs:")
        cur.execute("SELECT COALESCE(nilai_huruf,'(null)'), COUNT(*) FROM krs GROUP BY 1 ORDER BY 1")
        for r in cur.fetchall():
            lines.append(f"  {r[0]:<7} {r[1]:>10,}")
        lines.append("\nJumlah KRS per semester:")
        cur.execute("""SELECT k.semester, COUNT(*) FROM krs r JOIN kelas k ON k.id_kelas=r.id_kelas
                       GROUP BY k.semester ORDER BY k.semester""")
        for r in cur.fetchall():
            lines.append(f"  {r[0]:<18} {r[1]:>9,}")
    conn.close()
    text = "\n".join(lines)
    print("\n" + text)
    with open(os.path.join(args.out, "ringkasan_generate.txt"), "w", encoding="utf-8") as f:
        f.write(text + "\n")
    for p in files.values():
        os.remove(p)
    os.rmdir(tmp)
    log(f"selesai dalam {time.time() - t_total:.1f} detik")


if __name__ == "__main__":
    main()
