#!/usr/bin/env python3
"""
Membuat file CSV data uji JMeter dari database (nilai nyata, bukan karangan).
  python jmeter/export_csv.py            (env: DB_HOST, DB_PORT, MYSQL_ROOT_PASSWORD)
  docker compose --profile seed run --rm generator python jmeter/export_csv.py
Password akun uji mengikuti aturan generator (data fiktif):
  mahasiswa = tanggal lahir ddmmyyyy, staf = Baa#2026NN, pimpinan = Pimpinan#2026
"""
import csv, os, random
import pymysql

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
SEM_DAFTAR = os.environ.get("SEMESTER_PENDAFTARAN", "2026/2027 Genap")
rnd = random.Random(42)


def main():
    os.makedirs(OUT, exist_ok=True)
    conn = pymysql.connect(host=os.environ.get("DB_HOST", "127.0.0.1"), port=int(os.environ.get("DB_PORT", 3306)),
                           user="root", password=os.environ.get("MYSQL_ROOT_PASSWORD", ""), database="sia")
    cur = conn.cursor()

    def write(name, header, rows):
        with open(os.path.join(OUT, name), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow(header)
            w.writerows(rows)
        print(f"  {name:<24} {len(rows):>6} baris")

    # S1: akun mahasiswa untuk login berulang
    cur.execute("""SELECT nim, DATE_FORMAT(tanggal_lahir, '%%d%%m%%Y') FROM mahasiswa
                   WHERE status IN (%s, %s) ORDER BY RAND(7) LIMIT 3000""", ("AKTIF", "CUTI"))
    write("mahasiswa_login.csv", ["nim", "password"], cur.fetchall())

    # S4: mahasiswa AKTIF, UKT LUNAS, belum mengisi KRS di semester pendaftaran -> transaksi tidak saling bentrok
    cur.execute("""SELECT m.nim, DATE_FORMAT(m.tanggal_lahir, '%%d%%m%%Y')
                     FROM mahasiswa m
                     JOIN pembayaran p ON p.nim = m.nim AND p.semester = %s AND p.status = 'LUNAS'
                    WHERE m.status = 'AKTIF'
                      AND NOT EXISTS (SELECT 1 FROM krs r JOIN kelas k ON k.id_kelas = r.id_kelas
                                       WHERE r.nim = m.nim AND k.semester = %s)
                    ORDER BY RAND(11) LIMIT 2000""", (SEM_DAFTAR, SEM_DAFTAR))
    write("mahasiswa_tulis.csv", ["nim", "password"], cur.fetchall())

    write("staf.csv", ["username", "password"], [(f"baa{i:02d}", f"Baa#2026{i:02d}") for i in range(1, 21)])
    write("pimpinan.csv", ["username", "password"],
          [(u, "Pimpinan#2026") for u in ("dekan", "wadek1", "kaprodi_if", "kaprodi_si", "kaprodi_ti",
                                          "kaprodi_ds", "kaprodi_rpl")])

    cur.execute("SELECT DISTINCT semester FROM kelas ORDER BY semester")
    semesters = [r[0] for r in cur.fetchall()]
    write("laporan_semester.csv", ["semester"], [(x,) for x in semesters if x != SEM_DAFTAR])

    # S2: kombinasi filter pencarian dengan nilai yang benar-benar ada di data
    cur.execute("""SELECT r.nim, SUBSTRING_INDEX(m.nama, ' ', 1), k.kode_mk, k.semester, m.prodi, r.nilai_huruf
                     FROM krs r JOIN mahasiswa m ON m.nim = r.nim JOIN kelas k ON k.id_kelas = r.id_kelas
                    WHERE r.id_krs IN (SELECT id_krs FROM (SELECT FLOOR(1 + RAND(3) * 1000000) AS id_krs
                                       FROM information_schema.COLUMNS LIMIT 3000) x)""")
    sample = cur.fetchall()
    rows = []
    for nim, nama, kode, smt, prodi, huruf in sample:
        pola = rnd.choices(["nim", "nama_smt", "mk_smt", "prodi_nilai_smt", "smt", "nama"],
                           [30, 20, 20, 15, 10, 5])[0]
        if pola == "nim":
            rows.append((nim, "", "", "", "", ""))
        elif pola == "nama_smt":
            rows.append(("", nama, "", smt, "", ""))
        elif pola == "mk_smt":
            rows.append(("", "", kode, smt, "", ""))
        elif pola == "prodi_nilai_smt":
            rows.append(("", "", "", smt, prodi, huruf or "B"))
        elif pola == "smt":
            rows.append(("", "", "", smt, "", ""))
        else:
            rows.append(("", nama, "", "", "", ""))
    rnd.shuffle(rows)
    write("cari.csv", ["nim", "nama", "kode_mk", "semester", "prodi", "nilai_huruf"], rows[:2000])
    conn.close()


if __name__ == "__main__":
    print("Menulis CSV ke", OUT)
    main()
