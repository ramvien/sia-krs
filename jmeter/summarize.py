#!/usr/bin/env python3
"""
Meringkas hasil JMeter (.jtl format CSV) menjadi tabel + grafik untuk laporan Tahap 4.
  python3 summarize.py results/load_50u_xxx              -> ringkasan.md (per sampler & per skenario)
  python3 summarize.py results/load_50u_xxx --error-rate -> cetak error rate total (dipakai run_stress.sh)
  python3 summarize.py results/stress_xxx --stress       -> ringkasan_stress.md + grafik_stress.png
"""
import csv, glob, math, os, re, sys
from collections import defaultdict


def pct(vals, p):
    if not vals:
        return 0
    k = (len(vals) - 1) * p / 100
    f, c = math.floor(k), math.ceil(k)
    return vals[int(k)] if f == c else vals[f] + (vals[c] - vals[f]) * (k - f)


def read_jtl(path):
    rows = []
    with open(path, newline="", encoding="utf-8", errors="replace") as f:
        for r in csv.DictReader(f):
            try:
                rows.append(dict(ts=int(r["timeStamp"]), el=int(r["elapsed"]), label=r["label"],
                                 ok=r["success"].lower() == "true", code=r["responseCode"],
                                 msg=(r.get("failureMessage") or r.get("responseMessage") or "")[:80],
                                 threads=int(r.get("allThreads") or 0)))
            except (KeyError, ValueError):
                continue
    return rows


def stats(rows):
    if not rows:
        return None
    el = sorted(r["el"] for r in rows)
    start = min(r["ts"] for r in rows)
    end = max(r["ts"] + r["el"] for r in rows)
    dur = max(1, (end - start) / 1000)
    err = sum(1 for r in rows if not r["ok"])
    return dict(n=len(rows), avg=sum(el) / len(el), p50=pct(el, 50), p90=pct(el, 90), p95=pct(el, 95),
                p99=pct(el, 99), max=el[-1], err=100 * err / len(rows), tput=len(rows) / dur, dur=dur,
                threads=max(r["threads"] for r in rows))


def skenario(label):
    m = re.match(r"(S\d)", label)
    return m.group(1) if m else "lain"


NAMA = {"S1": "S1 Login", "S2": "S2 Pencarian KRS", "S3": "S3 Laporan", "S4": "S4 Transaksi tulis"}


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "|".join("---:" if i else "---" for i in range(len(header))) + "|"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def fmt(s):
    return [s["n"], f"{s['avg']:.0f}", f"{s['p50']:.0f}", f"{s['p90']:.0f}", f"{s['p95']:.0f}", f"{s['p99']:.0f}",
            f"{s['max']:.0f}", f"{s['err']:.2f}", f"{s['tput']:.2f}"]


def summarize_dir(d):
    rows = read_jtl(os.path.join(d, "hasil.jtl"))
    by_label, by_sc = defaultdict(list), defaultdict(list)
    for r in rows:
        by_label[r["label"]].append(r)
        by_sc[skenario(r["label"])].append(r)
    H = ["Sampler", "Jumlah", "Avg ms", "P50", "P90", "P95", "P99", "Max", "Error %", "Throughput/s"]
    total = stats(rows)
    lines = [f"# Ringkasan pengujian: {os.path.basename(d.rstrip('/'))}", ""]
    p = os.path.join(d, "parameter.txt")
    if os.path.exists(p):
        lines += ["Parameter: `" + open(p).read().strip() + "`", ""]
    lines += ["## Per skenario", table(["Skenario"] + H[1:], [[NAMA.get(k, k)] + fmt(stats(v)) for k, v in sorted(by_sc.items())]
                                       + [["**TOTAL**"] + fmt(total)]), ""]
    lines += ["## Per sampler", table(H, [[k] + fmt(stats(v)) for k, v in sorted(by_label.items())]), ""]
    errs = defaultdict(int)
    for r in rows:
        if not r["ok"]:
            errs[(r["label"], r["code"], r["msg"])] += 1
    if errs:
        lines += ["## Error yang terjadi", table(["Sampler", "Kode", "Pesan", "Jumlah"],
                                                [[a, b, c, n] for (a, b, c), n in sorted(errs.items(), key=lambda x: -x[1])[:15]]), ""]
    text = "\n".join(lines)
    with open(os.path.join(d, "ringkasan.md"), "w", encoding="utf-8") as f:
        f.write(text + "\n")
    return total, {k: stats(v) for k, v in by_sc.items()}, text


def stress(root):
    steps = []
    for d in sorted(glob.glob(os.path.join(root, "step_*"))):
        if not os.path.exists(os.path.join(d, "hasil.jtl")):
            continue
        users = int(re.search(r"step_(\d+)", d).group(1))
        total, sc, _ = summarize_dir(d)
        if total:
            steps.append((users, total, sc))
    if not steps:
        sys.exit("tidak ada hasil tahap")
    H = ["User", "Sampel", "Throughput/s", "Avg ms", "P95 ms", "P99 ms", "Error %",
         "P95 Login", "P95 Cari", "P95 Laporan", "P95 Tulis"]
    rows = []
    for u, t, sc in steps:
        g = lambda k: f"{sc[k]['p95']:.0f}" if k in sc else "-"
        rows.append([u, t["n"], f"{t['tput']:.1f}", f"{t['avg']:.0f}", f"{t['p95']:.0f}", f"{t['p99']:.0f}",
                     f"{t['err']:.2f}", g("S1"), g("S2"), g("S3"), g("S4")])
    # breaking point: tahap pertama dengan error > 1% atau P95 > 3000 ms atau throughput turun
    bp = None
    best = 0
    for u, t, _ in steps:
        if t["err"] > 1 or t["p95"] > 3000 or (best and t["tput"] < best * 0.95):
            bp = u
            break
        best = max(best, t["tput"])
    lines = [f"# Ringkasan stress test: {os.path.basename(root.rstrip('/'))}", "",
             table(H, rows), "",
             f"**Breaking point (kriteria: error > 1% ATAU P95 > 3000 ms ATAU throughput turun): "
             f"{'sekitar ' + str(bp) + ' user' if bp else 'belum tercapai pada tahap yang diuji'}**", ""]
    with open(os.path.join(root, "ringkasan_stress.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        u = [s[0] for s in steps]
        fig, ax = plt.subplots(1, 3, figsize=(15, 4.2))
        ax[0].plot(u, [s[1]["avg"] for s in steps], "o-", label="rata-rata")
        ax[0].plot(u, [s[1]["p95"] for s in steps], "s-", label="P95")
        ax[0].plot(u, [s[1]["p99"] for s in steps], "^-", label="P99")
        ax[0].set_title("Waktu respons (ms)")
        ax[0].legend()
        ax[1].plot(u, [s[1]["tput"] for s in steps], "o-", color="#1f7a4d")
        ax[1].set_title("Throughput (request/detik)")
        ax[2].plot(u, [s[1]["err"] for s in steps], "o-", color="#b4232a")
        ax[2].set_title("Error rate (%)")
        for a in ax:
            a.set_xlabel("Jumlah pengguna virtual")
            a.grid(alpha=.3)
            if bp:
                a.axvline(bp, color="gray", ls="--", lw=1)
        fig.tight_layout()
        fig.savefig(os.path.join(root, "grafik_stress.png"), dpi=150)
        print("grafik:", os.path.join(root, "grafik_stress.png"))
    except ImportError:
        print("(matplotlib tidak terpasang: pip install matplotlib untuk grafik)")


if __name__ == "__main__":
    d = sys.argv[1]
    if "--stress" in sys.argv:
        stress(d)
    elif "--error-rate" in sys.argv:
        t = stats(read_jtl(os.path.join(d, "hasil.jtl")))
        print(f"{t['err']:.2f}" if t else "100")
    else:
        print(summarize_dir(d)[2])
