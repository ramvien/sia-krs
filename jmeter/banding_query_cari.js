// Membandingkan hasil & waktu pencarian KRS: query awal vs DEFERRED JOIN (eksperimen perbaikan).
// Jalankan dua backend:  SEARCH_DEFERRED_JOIN=false (port 3000)  dan  PORT=3001 (default true),
// lalu:  node jmeter/banding_query_cari.js   -> "SAMA" berarti 2 halaman hasil identik.
const qs=['semester=2024/2025 Genap','semester=2019/2020 Ganjil','nama=Budi','prodi=Data Science&nilai_huruf=E','kode_mk=MK017','nim=1103181585','status=BATAL','','semester=2024/2025 Genap&prodi=Informatika','nilai_huruf=A&semester=2022/2023 Genap'];
(async()=>{const tok=async p=>(await (await fetch(`http://localhost:${p}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'Admin#2026'})})).json()).token;
const t={3000:await tok(3000),3001:await tok(3001)};
for(const q of qs){const r={};for(const p of [3000,3001]){let ids=[],ms=0,before='';for(let pg=0;pg<2;pg++){const j=await (await fetch(`http://localhost:${p}/api/krs?${encodeURI(q)}${before}`,{headers:{Authorization:'Bearer '+t[p]}})).json();ids.push(...j.data.map(d=>JSON.stringify(d)));ms+=j.query_ms;before=j.next_before?`&before=${j.next_before}`:'';}r[p]={h:ids.join('|'),ms}}
console.log((r[3000].h===r[3001].h?'SAMA ':'BEDA ')+q.padEnd(45)+` awal ${r[3000].ms.toFixed(0)} ms -> deferred ${r[3001].ms.toFixed(0)} ms`)}})();
