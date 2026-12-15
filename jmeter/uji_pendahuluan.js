#!/usr/bin/env node
/*
 * UJI PENDAHULUAN (BUKAN pengganti JMeter)
 * Menjalankan skenario yang sama dengan rencana.jmx (S1-S4) memakai fetch Node.js, lalu menulis
 * hasil dalam format .jtl CSV agar bisa dibaca summarize.py. Dipakai untuk:
 *   - memastikan semua endpoint & CSV data uji benar sebelum menjalankan JMeter
 *   - uji cepat di mesin yang belum memasang JMeter
 * Hasil resmi Tahap 4 tetap dari JMeter (run_load.sh / run_stress.sh).
 *
 *   node jmeter/uji_pendahuluan.js <users> <durasi_detik> <folder_output> [base_url]
 */
const fs = require('fs');
const path = require('path');

const [users = 20, duration = 60, outDir = 'results/pendahuluan', base = 'http://localhost:8080'] = process.argv.slice(2);
const N = Number(users);
const DUR = Number(duration) * 1000;
const THINK_MIN = Number(process.env.THINK_MIN ?? 1000);
const THINK_RANGE = Number(process.env.THINK_RANGE ?? 2000);
const RAMP = Number(process.env.RAMPUP ?? 10) * 1000;

const dataDir = path.join(__dirname, 'data');
function readCsv(name) {
  const [head, ...lines] = fs.readFileSync(path.join(dataDir, name), 'utf8').trim().split(/\r?\n/);
  const keys = head.split(',');
  return lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [keys[i], v])));
}
const D = {
  login: readCsv('mahasiswa_login.csv'), tulis: readCsv('mahasiswa_tulis.csv'), staf: readCsv('staf.csv'),
  pimpinan: readCsv('pimpinan.csv'), smt: readCsv('laporan_semester.csv'), cari: readCsv('cari.csv'),
};
const cursor = {};
const next = (k) => { cursor[k] = ((cursor[k] ?? -1) + 1) % D[k].length; return D[k][cursor[k]]; };

fs.mkdirSync(outDir, { recursive: true });
const jtl = fs.createWriteStream(path.join(outDir, 'hasil.jtl'));
jtl.write('timeStamp,elapsed,label,responseCode,responseMessage,threadName,dataType,success,failureMessage,bytes,sentBytes,grpThreads,allThreads,URL,Latency,IdleTime,Connect\n');
let active = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const think = () => sleep(THINK_MIN + Math.random() * THINK_RANGE);

async function req(label, method, url, { token, body, expect = 200, thread }) {
  const t0 = Date.now();
  let code = 0; let json = null; let msg = '';
  try {
    const r = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    code = r.status;
    json = await r.json().catch(() => null);
    if (code !== expect) msg = (json && json.code) || `HTTP ${code}`;
  } catch (e) { msg = e.message; }
  const el = Date.now() - t0;
  jtl.write(`${t0},${el},${label},${code},${msg ? 'ERR' : 'OK'},${thread},text,${!msg},${msg.replace(/,/g, ' ')},0,0,${active},${active},${base + url},${el},0,0\n`);
  return msg ? null : json;
}
const q = (o) => '?' + new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();

const scenarios = {
  async S1(th, end) {
    while (Date.now() < end) {
      const a = next('login'); await think();
      await req('S1 Login', 'POST', '/api/auth/login', { body: { username: a.nim, password: a.password }, thread: th });
    }
  },
  async S2(th, end) {
    const a = next('staf'); await think();
    const l = await req('S2 Login staf', 'POST', '/api/auth/login', { body: { username: a.username, password: a.password }, thread: th });
    if (!l) return;
    while (Date.now() < end) {
      const c = next('cari'); await think();
      const f = { nim: c.nim, nama: c.nama, kode_mk: c.kode_mk, semester: c.semester, prodi: c.prodi, nilai_huruf: c.nilai_huruf, limit: 20 };
      const r = await req('S2 Cari KRS', 'GET', '/api/krs' + q(f), { token: l.token, thread: th });
      if (r && r.next_before) {
        await think();
        await req('S2 Cari KRS halaman 2', 'GET', '/api/krs' + q({ ...f, before: r.next_before }), { token: l.token, thread: th });
      }
    }
  },
  async S3(th, end) {
    const a = next('pimpinan'); await think();
    const l = await req('S3 Login pimpinan', 'POST', '/api/auth/login', { body: { username: a.username, password: a.password }, thread: th });
    if (!l) return;
    while (Date.now() < end) {
      await think();
      await req('S3 Laporan ringkasan', 'GET', '/api/laporan/ringkasan' + q({ semester: next('smt').semester }), { token: l.token, thread: th });
    }
  },
  async S4(th, end) {
    const a = next('tulis'); await think();
    const l = await req('S4 Login mahasiswa', 'POST', '/api/auth/login', { body: { username: a.nim, password: a.password }, thread: th });
    if (!l) return;
    while (Date.now() < end) {
      await think();
      const p = await req('S4 Lihat penawaran', 'GET', '/api/kelas/penawaran?tersedia=1', { token: l.token, thread: th });
      if (!p || !p.data.length) continue;
      const k = p.data[Math.floor(Math.random() * p.data.length)];
      await think();
      const r = await req('S4 Ambil KRS (POST)', 'POST', '/api/krs', { token: l.token, body: { id_kelas: k.id_kelas }, expect: 201, thread: th });
      if (!r) continue;
      await think();
      await req('S4 Batal KRS (DELETE)', 'DELETE', `/api/krs/${r.id_krs}`, { token: l.token, thread: th });
    }
  },
};

(async () => {
  const split = { S2: Math.max(1, Math.round(N * 0.6)), S3: Math.max(1, Math.round(N * 0.15)), S4: Math.max(1, Math.round(N * 0.15)) };
  split.S1 = Math.max(1, N - split.S2 - split.S3 - split.S4);
  fs.writeFileSync(path.join(outDir, 'parameter.txt'),
    `alat=uji_pendahuluan.js (bukan JMeter) users=${N} t_login=${split.S1} t_cari=${split.S2} t_laporan=${split.S3} t_tulis=${split.S4} durasi=${duration}s think=${THINK_MIN}-${THINK_MIN + THINK_RANGE}ms\n`);
  console.log('komposisi thread', split);
  const end = Date.now() + DUR;
  const all = [];
  let i = 0;
  const total = Object.values(split).reduce((a, b) => a + b, 0);
  for (const [sc, n] of Object.entries(split)) {
    for (let k = 0; k < n; k++) {
      const delay = (RAMP * i++) / total;
      all.push(sleep(delay).then(async () => { active++; try { await scenarios[sc](`${sc}-${k + 1}`, end); } finally { active--; } }));
    }
  }
  await Promise.all(all);
  jtl.end();
  console.log('selesai ->', path.join(outDir, 'hasil.jtl'));
})();
