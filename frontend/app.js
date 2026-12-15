// SIA-KRS frontend (HTML + JavaScript biasa, tanpa framework)
'use strict';

const API = '/api';
const state = { token: null, user: null, info: null };
const $ = (sel, root = document) => root.querySelector(sel);

// ---------------------------------------------------------------- util
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (n == null ? '-' : Number(n).toLocaleString('id-ID'));
const rupiah = (n) => 'Rp ' + fmt(n);

function store(key, val) {
  try { if (val == null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, val); } catch (_) { /* abaikan */ }
}
function load(key) { try { return sessionStorage.getItem(key); } catch (_) { return null; } }

function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (bad ? ' bad' : '');
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({ ok: false, message: 'Respons tidak valid' }));
  if (res.status === 401 && state.token) { logout(); throw new Error('Sesi berakhir, silakan login ulang'); }
  if (!res.ok || data.ok === false) throw new Error(data.message || 'Terjadi kesalahan');
  return data;
}

function qs(obj) {
  const p = new URLSearchParams();
  Object.entries(obj).forEach(([k, v]) => { if (v !== '' && v != null) p.set(k, v); });
  const s = p.toString();
  return s ? '?' + s : '';
}

function statusBadge(s) {
  const cls = { LULUS: 'ok', AKTIF: 'warn', TIDAK_LULUS: 'bad', BATAL: '', LUNAS: 'ok', BELUM: 'bad', CUTI: 'warn', DO: 'bad' }[s] ?? '';
  return `<span class="badge ${cls}">${esc(s)}</span>`;
}

function table(cols, rows, empty = 'Tidak ada data') {
  if (!rows.length) return `<p class="muted">${empty}</p>`;
  return `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td class="${c.num ? 'num' : ''}">${c.html ? c.html(r) : esc(r[c.key] ?? '-')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

const PRODI = ['Informatika', 'Sistem Informasi', 'Teknologi Informasi', 'Data Science', 'Rekayasa Perangkat Lunak'];
const opts = (list, sel = '', blank = 'Semua') =>
  (blank ? `<option value="">${blank}</option>` : '') + list.map((v) => `<option ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
const SEMESTERS = [];
for (let y = 2026; y >= 2018; y--) SEMESTERS.push(`${y}/${y + 1} Genap`, `${y}/${y + 1} Ganjil`);

// ---------------------------------------------------------------- menu per role
const MENU = {
  mahasiswa: [['isi-krs', 'Isi KRS'], ['riwayat', 'Riwayat KRS'], ['profil', 'Profil']],
  dosen: [['kelas-saya', 'Kelas Saya'], ['cari-krs', 'Cari KRS']],
  admin: [['mahasiswa', 'Mahasiswa'], ['matakuliah', 'Mata Kuliah'], ['kelas', 'Kelas'], ['cari-krs', 'Cari KRS'],
    ['laporan', 'Laporan'], ['audit', 'Audit Log']],
  pimpinan: [['laporan', 'Laporan'], ['cari-krs', 'Cari KRS']],
};
const ROLE_LABEL = { mahasiswa: 'Mahasiswa', dosen: 'Dosen', admin: 'Admin / BAA', pimpinan: 'Pimpinan' };

function renderShell() {
  $('#login-view').hidden = true;
  $('#app-view').hidden = false;
  $('#user-name').textContent = state.user.nama;
  $('#role-label').textContent = ROLE_LABEL[state.user.role];
  $('#nav').innerHTML = MENU[state.user.role].map(([id, label]) => `<a href="#${id}" data-page="${id}">${esc(label)}</a>`).join('');
}

function route() {
  if (!state.user) return;
  const menu = MENU[state.user.role];
  const page = location.hash.slice(1) || menu[0][0];
  const item = menu.find(([id]) => id === page) || menu[0];
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === item[0]));
  $('#page-title').textContent = item[1];
  $('#content').innerHTML = '<p class="muted">Memuat...</p>';
  PAGES[item[0]]().catch((e) => { $('#content').innerHTML = `<div class="card error">${esc(e.message)}</div>`; });
}

// ---------------------------------------------------------------- halaman
const PAGES = {};

// ===== Mahasiswa: Isi KRS (transaksi) =====
PAGES['isi-krs'] = async () => {
  const [saya, pen] = await Promise.all([api('/krs/saya'), api('/kelas/penawaran')]);
  const bayar = saya.pembayaran;
  const bisa = bayar && bayar.status === 'LUNAS';
  $('#content').innerHTML = `
    <div class="stats">
      <div class="stat"><span>Semester</span><b>${esc(saya.semester)}</b></div>
      <div class="stat"><span>SKS diambil</span><b>${saya.total_sks} / ${saya.max_sks}</b></div>
      <div class="stat"><span>UKT</span><b>${bayar ? statusBadge(bayar.status) : '-'}</b>${bayar ? `<span>${rupiah(bayar.nominal)}</span>` : ''}</div>
    </div>
    ${bisa ? '' : '<div class="card error">UKT semester ini belum lunas. Pengisian KRS belum bisa dilakukan.</div>'}
    <div class="card"><h2>KRS yang sudah diambil</h2>
      ${table([{ label: 'Kode', key: 'kode_mk' }, { label: 'Mata Kuliah', key: 'nama_mk' }, { label: 'SKS', key: 'sks', num: true },
        { label: 'Kelas', key: 'nama_kelas' }, { label: 'Jadwal', html: (r) => `${esc(r.hari)} ${esc(r.jam)} · ${esc(r.ruang)}` },
        { label: 'Status', html: (r) => statusBadge(r.status) },
        { label: '', html: (r) => (r.status === 'AKTIF' ? `<button class="btn sm danger" data-batal="${r.id_krs}">Batal</button>` : '') }],
        saya.data, 'Belum ada kelas yang diambil')}
    </div>
    <div class="card"><h2>Penawaran kelas (prodi Anda)</h2>
      ${table([{ label: 'Smt', key: 'smt_kurikulum', num: true }, { label: 'Kode', key: 'kode_mk' }, { label: 'Mata Kuliah', key: 'nama_mk' },
        { label: 'SKS', key: 'sks', num: true }, { label: 'Kelas', key: 'nama_kelas' }, { label: 'Dosen', key: 'dosen' },
        { label: 'Jadwal', html: (r) => `${esc(r.hari)} ${esc(r.jam)}` },
        { label: 'Terisi', html: (r) => `${r.terisi}/${r.kuota}` },
        { label: '', html: (r) => `<button class="btn sm primary" data-ambil="${r.id_kelas}" ${!bisa || r.terisi >= r.kuota ? 'disabled' : ''}>Ambil</button>` }],
        pen.data, 'Tidak ada kelas yang bisa diambil')}
    </div>`;
};

// ===== Mahasiswa: Riwayat =====
PAGES.riwayat = async (semester) => {
  const d = await api('/krs/saya' + qs({ semester: semester || load('riwayat_smt') || '' }));
  const dinilai = d.data.filter((r) => r.nilai_huruf);
  const bobot = { A: 4, AB: 3.5, B: 3, C: 2, D: 1, E: 0 };
  const sks = dinilai.reduce((a, r) => a + r.sks, 0);
  const ips = sks ? (dinilai.reduce((a, r) => a + bobot[r.nilai_huruf] * r.sks, 0) / sks).toFixed(2) : '-';
  $('#content').innerHTML = `
    <div class="card"><div class="filters"><label>Semester <select id="riwayat-smt">${opts(d.daftar_semester, d.semester, '')}</select></label>
      <div class="stat"><span>IPS</span><b>${ips}</b></div></div></div>
    <div class="card">${table([{ label: 'Kode', key: 'kode_mk' }, { label: 'Mata Kuliah', key: 'nama_mk' }, { label: 'SKS', key: 'sks', num: true },
      { label: 'Kelas', key: 'nama_kelas' }, { label: 'Dosen', key: 'dosen' }, { label: 'Nilai', key: 'nilai_angka', num: true },
      { label: 'Huruf', key: 'nilai_huruf' }, { label: 'Status', html: (r) => statusBadge(r.status) }], d.data)}</div>`;
  $('#riwayat-smt').addEventListener('change', (e) => { store('riwayat_smt', e.target.value); PAGES.riwayat(e.target.value); });
};

// ===== Mahasiswa: Profil (data terenkripsi didekripsi backend) =====
PAGES.profil = async () => {
  const { data: m } = await api('/mahasiswa/' + state.user.nim);
  const rows = [['NIM', m.nim], ['Nama', m.nama], ['Email', m.email], ['Prodi', m.prodi], ['Angkatan', m.angkatan],
    ['Tanggal lahir', m.tanggal_lahir], ['Kota asal', m.kota_asal], ['IPK', m.ipk ?? '-'], ['Status', m.status],
    ['NIK (terenkripsi di DB)', m.nik], ['No. HP (terenkripsi di DB)', m.no_hp]];
  $('#content').innerHTML = `<div class="card"><table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table></div>`;
};

// ===== Dosen: kelas & input nilai =====
PAGES['kelas-saya'] = async (semester) => {
  const d = await api('/kelas/saya' + qs({ semester: semester || '' }));
  $('#content').innerHTML = `
    <div class="card"><div class="filters"><label>Semester <select id="dsn-smt">${opts(SEMESTERS, d.semester, '')}</select></label>
      <span class="muted">Input nilai hanya untuk semester berjalan (${esc(d.semester_berjalan)})</span></div></div>
    <div class="card">${table([{ label: 'Kode', key: 'kode_mk' }, { label: 'Mata Kuliah', key: 'nama_mk' }, { label: 'Kelas', key: 'nama_kelas' },
      { label: 'Jadwal', html: (r) => `${esc(r.hari)} ${esc(r.jam)} · ${esc(r.ruang)}` }, { label: 'Peserta', html: (r) => `${r.terisi}/${r.kuota}` },
      { label: '', html: (r) => `<button class="btn sm" data-peserta="${r.id_kelas}">Peserta</button>` }], d.data, 'Tidak ada kelas pada semester ini')}</div>
    <div id="peserta"></div>`;
  $('#dsn-smt').addEventListener('change', (e) => PAGES['kelas-saya'](e.target.value));
};

async function showPeserta(id) {
  const d = await api(`/kelas/${id}/peserta`);
  $('#peserta').innerHTML = `<div class="card"><h2>${esc(d.kelas.kode_mk)} ${esc(d.kelas.nama_mk)} – Kelas ${esc(d.kelas.nama_kelas)} (${esc(d.kelas.semester)})</h2>
    ${table([{ label: 'NIM', key: 'nim' }, { label: 'Nama', key: 'nama' }, { label: 'Status', html: (r) => statusBadge(r.status) },
      { label: 'Nilai', html: (r) => (d.bisa_input_nilai
        ? `<input type="number" min="0" max="100" step="0.1" value="${r.nilai_angka ?? ''}" style="width:80px" data-nilai-input="${r.id_krs}">
           <button class="btn sm" data-simpan-nilai="${r.id_krs}">Simpan</button>` : esc(r.nilai_angka ?? '-')) },
      { label: 'Huruf', html: (r) => `<span id="huruf-${r.id_krs}">${esc(r.nilai_huruf ?? '-')}</span>` }], d.data)}</div>`;
  $('#peserta').scrollIntoView({ behavior: 'smooth' });
}

// ===== Pencarian tabel besar (keyset pagination) =====
PAGES['cari-krs'] = async () => {
  const isMhs = state.user.role === 'mahasiswa';
  $('#content').innerHTML = `
    <div class="card"><form id="cari-form" class="filters">
      ${isMhs ? '' : '<label>NIM <input name="nim" maxlength="10" size="11"></label><label>Nama (awalan) <input name="nama" maxlength="60"></label>'}
      <label>Kode MK <input name="kode_mk" maxlength="8" size="8" placeholder="MK001"></label>
      <label>Semester <select name="semester">${opts(SEMESTERS)}</select></label>
      ${isMhs ? '' : `<label>Prodi <select name="prodi">${opts(PRODI)}</select></label>`}
      <label>Nilai <select name="nilai_huruf">${opts(['A', 'AB', 'B', 'C', 'D', 'E'])}</select></label>
      <label>Status <select name="status">${opts(['AKTIF', 'LULUS', 'TIDAK_LULUS', 'BATAL'])}</select></label>
      <button class="btn primary">Cari</button></form></div>
    <div class="card" id="cari-hasil"></div>`;
  const stack = [];
  const run = async (before) => {
    const f = Object.fromEntries(new FormData($('#cari-form')));
    const d = await api('/krs' + qs({ ...f, before, limit: 20 }));
    if (!$('#cari-hasil')) return;                 // halaman sudah berpindah
    $('#cari-hasil').innerHTML = table([{ label: 'ID', key: 'id_krs', num: true }, { label: 'NIM', key: 'nim' }, { label: 'Nama', key: 'nama' },
      { label: 'Prodi', key: 'prodi' }, { label: 'Semester', key: 'semester' }, { label: 'Kode', key: 'kode_mk' }, { label: 'Mata Kuliah', key: 'nama_mk' },
      { label: 'Kls', key: 'nama_kelas' }, { label: 'Nilai', key: 'nilai_angka', num: true }, { label: 'Huruf', key: 'nilai_huruf' },
      { label: 'Status', html: (r) => statusBadge(r.status) }], d.data)
      + `<div class="pager"><span>Waktu query ${d.query_ms} ms · ${d.data.length} baris per halaman</span><span>
        <button class="btn sm" id="prev" ${stack.length ? '' : 'disabled'}>‹ Sebelumnya</button>
        <button class="btn sm" id="next" ${d.next_before ? '' : 'disabled'}>Berikutnya ›</button></span></div>`;
    $('#prev').addEventListener('click', () => { stack.pop(); run(stack[stack.length - 1]); });
    $('#next').addEventListener('click', () => { stack.push(d.next_before); run(d.next_before); });
  };
  $('#cari-form').addEventListener('submit', (e) => { e.preventDefault(); stack.length = 0; run().catch((er) => toast(er.message, true)); });
  run().catch((er) => toast(er.message, true));
};

// ===== Admin: CRUD generik =====
function crudPage(cfg) {
  return async () => {
    $('#content').innerHTML = `<div class="card"><form id="crud-filter" class="filters">${cfg.filters}
      <button class="btn">Filter</button><span style="flex:1"></span><button type="button" class="btn primary" id="crud-add">+ Tambah</button></form></div>
      <div class="card" id="crud-list"></div>`;
    let page = 1;
    const run = async () => {
      const f = Object.fromEntries(new FormData($('#crud-filter')));
      const d = await api(cfg.path + qs({ ...f, page }));
    if (!$('#crud-list')) return;                 // halaman sudah berpindah
      $('#crud-list').innerHTML = table([...cfg.cols, { label: '', html: (r) =>
        `<button class="btn sm" data-edit="${esc(r[cfg.key])}">Ubah</button> <button class="btn sm danger" data-hapus="${esc(r[cfg.key])}">Hapus</button>` }], d.data)
        + `<div class="pager"><span>Halaman ${page}</span><span><button class="btn sm" id="pg-prev" ${page > 1 ? '' : 'disabled'}>‹</button>
           <button class="btn sm" id="pg-next" ${d.has_next ? '' : 'disabled'}>›</button></span></div>`;
      $('#pg-prev').addEventListener('click', () => { page--; run(); });
      $('#pg-next').addEventListener('click', () => { page++; run(); });
    };
    $('#crud-filter').addEventListener('submit', (e) => { e.preventDefault(); page = 1; run().catch((er) => toast(er.message, true)); });
    $('#crud-add').addEventListener('click', () => openForm(cfg, null, run));
    $('#crud-list').addEventListener('click', async (e) => {
      const ed = e.target.dataset.edit; const hp = e.target.dataset.hapus;
      if (ed) { const { data } = await api(`${cfg.path}/${encodeURIComponent(ed)}`); openForm(cfg, data, run); }
      if (hp && confirm(`Hapus ${hp}?`)) {
        try { await api(`${cfg.path}/${encodeURIComponent(hp)}`, { method: 'DELETE' }); toast('Data dihapus'); run(); } catch (er) { toast(er.message, true); }
      }
    });
    await run();
  };
}

function openForm(cfg, data, done) {
  const dlg = $('#modal');
  const form = $('#modal-form');
  form.innerHTML = `<h2>${data ? 'Ubah' : 'Tambah'} ${esc(cfg.title)}</h2>
    ${cfg.fields.map((f) => {
      const v = data && !f.noPrefill ? (data[f.name] ?? '') : '';
      const ro = data && f.key ? 'readonly' : '';
      const input = f.options ? `<select name="${f.name}">${opts(f.options, String(v), f.optional ? '-' : '')}</select>`
        : `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${f.required && !(data && f.editOptional) ? 'required' : ''} ${ro} ${f.attrs || ''}>`;
      return `<label class="${f.full ? 'full' : ''}">${esc(f.label)}${input}</label>`;
    }).join('')}
    <p class="error full" id="form-error"></p>
    <div class="actions"><button class="btn" value="cancel" formnovalidate>Batal</button><button class="btn primary" id="form-save" value="save">Simpan</button></div>`;
  form.onsubmit = async (e) => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    Object.keys(body).forEach((k) => { if (body[k] === '') delete body[k]; });
    try {
      if (data) await api(`${cfg.path}/${encodeURIComponent(data[cfg.key])}`, { method: 'PUT', body });
      else await api(cfg.path, { method: 'POST', body });
      dlg.close(); toast('Tersimpan'); done();
    } catch (er) { $('#form-error').textContent = er.message; }
  };
  dlg.showModal();
}

PAGES.mahasiswa = crudPage({
  title: 'Mahasiswa', path: '/mahasiswa', key: 'nim',
  filters: `<label>NIM / Nama <input name="q" maxlength="60"></label><label>Prodi <select name="prodi">${opts(PRODI)}</select></label>
    <label>Angkatan <input name="angkatan" type="number" min="2000" max="2100" style="width:90px"></label>
    <label>Status <select name="status">${opts(['AKTIF', 'CUTI', 'LULUS', 'DO'])}</select></label>`,
  cols: [{ label: 'NIM', key: 'nim' }, { label: 'Nama', key: 'nama' }, { label: 'Prodi', key: 'prodi' }, { label: 'Angkatan', key: 'angkatan', num: true },
    { label: 'Kota', key: 'kota_asal' }, { label: 'IPK', key: 'ipk', num: true }, { label: 'Status', html: (r) => statusBadge(r.status) }],
  fields: [{ name: 'nim', label: 'NIM', required: true, key: true, attrs: 'pattern="[0-9]{10}" maxlength="10"' },
    { name: 'nama', label: 'Nama', required: true, attrs: 'maxlength="60"' },
    { name: 'prodi', label: 'Prodi', options: PRODI }, { name: 'angkatan', label: 'Angkatan', type: 'number', required: true },
    { name: 'tanggal_lahir', label: 'Tanggal lahir', type: 'date', required: true }, { name: 'kota_asal', label: 'Kota asal', required: true },
    { name: 'status', label: 'Status', options: ['AKTIF', 'CUTI', 'LULUS', 'DO'] },
    { name: 'nik', label: 'NIK (16 digit, disimpan terenkripsi)', required: true, editOptional: true, noPrefill: true, attrs: 'pattern="[0-9]{16}" maxlength="16" placeholder="kosongkan jika tidak diubah"' },
    { name: 'no_hp', label: 'No. HP', attrs: 'pattern="08[0-9]{8,11}"' }],
});

PAGES.matakuliah = crudPage({
  title: 'Mata Kuliah', path: '/matakuliah', key: 'kode_mk',
  filters: `<label>Kode / Nama <input name="q" maxlength="60"></label><label>Prodi <select name="prodi">${opts(PRODI)}</select></label>
    <label>Semester <select name="semester">${opts(['1', '2', '3', '4', '5', '6', '7', '8'])}</select></label>`,
  cols: [{ label: 'Kode', key: 'kode_mk' }, { label: 'Nama', key: 'nama_mk' }, { label: 'SKS', key: 'sks', num: true },
    { label: 'Smt', key: 'semester', num: true }, { label: 'Prodi', key: 'prodi' }, { label: 'Koordinator', key: 'koordinator' }],
  fields: [{ name: 'kode_mk', label: 'Kode MK', required: true, key: true, attrs: 'pattern="MK[0-9]{3,6}"' },
    { name: 'nama_mk', label: 'Nama mata kuliah', required: true, full: true, attrs: 'maxlength="80"' },
    { name: 'sks', label: 'SKS', type: 'number', required: true, attrs: 'min="1" max="6"' },
    { name: 'semester', label: 'Semester kurikulum', type: 'number', required: true, attrs: 'min="1" max="8"' },
    { name: 'prodi', label: 'Prodi', options: PRODI }, { name: 'id_koordinator', label: 'ID dosen koordinator', type: 'number' }],
});

// ===== Admin: kelas =====
PAGES.kelas = async () => {
  $('#content').innerHTML = `<div class="card"><form id="kls-form" class="filters">
    <label>Semester <select name="semester">${opts(SEMESTERS, state.info.semester_pendaftaran, '')}</select></label>
    <label>Prodi <select name="prodi">${opts(PRODI)}</select></label><label>Kode MK <input name="kode_mk" size="8"></label>
    <button class="btn">Tampilkan</button></form></div><div class="card" id="kls-list"></div>`;
  let page = 1;
  const run = async () => {
    const d = await api('/kelas' + qs({ ...Object.fromEntries(new FormData($('#kls-form'))), page }));
    if (!$('#kls-list')) return;                 // halaman sudah berpindah
    $('#kls-list').innerHTML = table([{ label: 'ID', key: 'id_kelas', num: true }, { label: 'Kode', key: 'kode_mk' }, { label: 'Mata Kuliah', key: 'nama_mk' },
      { label: 'Kls', key: 'nama_kelas' }, { label: 'Dosen', key: 'dosen' }, { label: 'Jadwal', html: (r) => `${esc(r.hari)} ${esc(r.jam)} · ${esc(r.ruang)}` },
      { label: 'Terisi', html: (r) => `<div class="bar" title="${r.terisi}/${r.kuota}"><i style="width:${Math.round(100 * r.terisi / r.kuota)}%"></i></div>` },
      { label: '', html: (r) => `${r.terisi}/${r.kuota}`, num: true }], d.data)
      + `<div class="pager"><span>Halaman ${page}</span><span><button class="btn sm" id="k-prev" ${page > 1 ? '' : 'disabled'}>‹</button>
         <button class="btn sm" id="k-next" ${d.has_next ? '' : 'disabled'}>›</button></span></div>`;
    $('#k-prev').addEventListener('click', () => { page--; run(); });
    $('#k-next').addEventListener('click', () => { page++; run(); });
  };
  $('#kls-form').addEventListener('submit', (e) => { e.preventDefault(); page = 1; run().catch((er) => toast(er.message, true)); });
  await run();
};

// ===== Laporan =====
PAGES.laporan = async (semester) => {
  const smt = semester || load('lap_smt') || '2025/2026 Genap';
  const [r, ket] = await Promise.all([api('/laporan/ringkasan' + qs({ semester: smt })), api('/laporan/keterisian')]);
  const maxD = Math.max(1, ...r.distribusi_nilai.map((x) => x.jumlah));
  const totKrs = r.per_prodi.reduce((a, x) => a + x.jumlah_krs, 0);
  $('#content').innerHTML = `
    <div class="card"><div class="filters"><label>Semester <select id="lap-smt">${opts(SEMESTERS, smt, '')}</select></label>
      <span class="muted">Waktu query: ${r.query_ms} ms</span><span style="flex:1"></span><button class="btn" id="lap-tren">Muat tren semua semester</button></div></div>
    <div class="stats"><div class="stat"><span>Total KRS</span><b>${fmt(totKrs)}</b></div>
      ${r.per_prodi.slice(0, 3).map((p) => `<div class="stat"><span>${esc(p.prodi)}</span><b>${fmt(p.jumlah_krs)}</b><span>rata-rata ${p.rata_nilai ?? '-'}</span></div>`).join('')}</div>
    <div class="grid2">
      <div class="card"><h2>Rekap per prodi</h2>${table([{ label: 'Prodi', key: 'prodi' }, { label: 'KRS', html: (x) => fmt(x.jumlah_krs), num: true },
        { label: 'Mahasiswa', html: (x) => fmt(x.jumlah_mahasiswa), num: true }, { label: 'Rata nilai', key: 'rata_nilai', num: true },
        { label: '% lulus', key: 'persen_lulus', num: true }], r.per_prodi)}</div>
      <div class="card"><h2>Distribusi nilai</h2><div class="hbars">${r.distribusi_nilai.map((x) =>
        `<div class="hbar"><b>${esc(x.nilai_huruf)}</b><div class="bar"><i style="width:${(100 * x.jumlah) / maxD}%"></i></div><span class="num">${fmt(x.jumlah)}</span></div>`).join('')
        || '<p class="muted">Belum ada nilai pada semester ini</p>'}</div></div>
    </div>
    <div class="card"><h2>10 mata kuliah dengan peminat terbanyak</h2>${table([{ label: 'Kode', key: 'kode_mk' }, { label: 'Mata Kuliah', key: 'nama_mk' },
      { label: 'Prodi', key: 'prodi' }, { label: 'Peminat', html: (x) => fmt(x.peminat), num: true }, { label: 'Kelas', key: 'jumlah_kelas', num: true }], r.top10)}</div>
    <div class="card"><h2>Keterisian kelas tertinggi – ${esc(ket.semester)}</h2>${table([{ label: 'Kode', key: 'kode_mk' }, { label: 'Mata Kuliah', key: 'nama_mk' },
      { label: 'Kelas', key: 'jumlah_kelas', num: true }, { label: 'Terisi', html: (x) => `${fmt(x.terisi)}/${fmt(x.kuota)}`, num: true },
      { label: '%', key: 'persen', num: true }], ket.data)}</div>
    <div id="tren"></div>`;
  $('#lap-smt').addEventListener('change', (e) => { store('lap_smt', e.target.value); PAGES.laporan(e.target.value); });
  $('#lap-tren').addEventListener('click', async () => {
    $('#tren').innerHTML = '<p class="muted">Memuat (agregasi 1 juta baris)...</p>';
    const t = await api('/laporan/tren');
    const mx = Math.max(...t.data.map((x) => x.jumlah_krs));
    $('#tren').innerHTML = `<div class="card"><h2>Tren jumlah KRS per semester <span class="muted">(${t.query_ms} ms)</span></h2><div class="hbars">${t.data.map((x) =>
      `<div class="hbar" style="grid-template-columns:130px 1fr 80px"><span>${esc(x.semester)}</span><div class="bar"><i style="width:${(100 * x.jumlah_krs) / mx}%"></i></div><span class="num">${fmt(x.jumlah_krs)}</span></div>`).join('')}</div></div>`;
  });
};

// ===== Audit log =====
PAGES.audit = async () => {
  $('#content').innerHTML = `<div class="card"><form id="aud-form" class="filters">
    <label>Tabel <select name="tabel">${opts(['krs', 'mahasiswa', 'mata_kuliah', 'app_user', 'pembayaran'])}</select></label>
    <label>Pengguna aplikasi <input name="app_user" maxlength="30"></label><button class="btn">Tampilkan</button></form></div><div class="card" id="aud-list"></div>`;
  const stack = [];
  const run = async (before) => {
    const d = await api('/audit' + qs({ ...Object.fromEntries(new FormData($('#aud-form'))), before }));
    if (!$('#aud-list')) return;                 // halaman sudah berpindah
    const js = (o) => `<code style="white-space:normal;font-size:11px">${esc(o ? JSON.stringify(o) : '')}</code>`;
    $('#aud-list').innerHTML = table([{ label: 'Waktu', key: 'waktu' }, { label: 'Akun DB', key: 'db_user' }, { label: 'Pengguna', key: 'app_user' },
      { label: 'Tabel', key: 'tabel' }, { label: 'Aksi', key: 'aksi' }, { label: 'PK', key: 'pk' },
      { label: 'Sebelum', html: (r) => js(r.data_lama) }, { label: 'Sesudah', html: (r) => js(r.data_baru) }], d.data)
      + `<div class="pager"><span></span><span><button class="btn sm" id="a-prev" ${stack.length ? '' : 'disabled'}>‹</button>
         <button class="btn sm" id="a-next" ${d.next_before ? '' : 'disabled'}>›</button></span></div>`;
    $('#a-prev').addEventListener('click', () => { stack.pop(); run(stack[stack.length - 1]); });
    $('#a-next').addEventListener('click', () => { stack.push(d.next_before); run(d.next_before); });
  };
  $('#aud-form').addEventListener('submit', (e) => { e.preventDefault(); stack.length = 0; run(); });
  await run();
};

// ---------------------------------------------------------------- event global (delegasi; CSP melarang onclick inline)
document.addEventListener('click', async (e) => {
  const t = e.target;
  try {
    if (t.dataset.ambil) {
      t.disabled = true;
      const r = await api('/krs', { method: 'POST', body: { id_kelas: Number(t.dataset.ambil) } });
      toast(`${r.kode_mk} berhasil diambil (total ${r.total_sks} SKS)`); route();
    } else if (t.dataset.batal) {
      if (!confirm('Batalkan kelas ini?')) return;
      await api('/krs/' + t.dataset.batal, { method: 'DELETE' }); toast('Kelas dibatalkan'); route();
    } else if (t.dataset.peserta) {
      await showPeserta(t.dataset.peserta);
    } else if (t.dataset.simpanNilai) {
      const id = t.dataset.simpanNilai;
      const v = $(`[data-nilai-input="${id}"]`).value;
      const r = await api(`/krs/${id}/nilai`, { method: 'PUT', body: { nilai_angka: v } });
      $(`#huruf-${id}`).textContent = r.data.nilai_huruf; toast('Nilai disimpan');
    }
  } catch (er) { toast(er.message, true); if (t.dataset.ambil) t.disabled = false; }
});

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  const body = Object.fromEntries(new FormData(e.target));
  try {
    const d = await api('/auth/login', { method: 'POST', body });
    state.token = d.token; state.user = d.user;
    store('token', d.token); store('user', JSON.stringify(d.user));
    await start();
  } catch (er) { $('#login-error').textContent = er.message; }
});

function logout() {
  state.token = null; state.user = null; store('token', null); store('user', null);
  $('#app-view').hidden = true; $('#login-view').hidden = false; location.hash = '';
}
$('#logout').addEventListener('click', logout);
window.addEventListener('hashchange', route);

async function start() {
  state.info = await api('/info');
  renderShell();
  route();
}

(function init() {
  state.token = load('token');
  try { state.user = JSON.parse(load('user') || 'null'); } catch (_) { state.user = null; }
  if (state.token && state.user) start().catch(logout);
  else $('#login-view').hidden = false;
})();
