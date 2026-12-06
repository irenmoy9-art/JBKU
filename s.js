// /api/s  ·  Halaman preview stock + data preview link WhatsApp (Open Graph)
// Link:   /api/s?t=<slug-toko>&c=<id-atau-kode-stock>
// Gambar: /api/s?t=...&c=...&img=1
// Cek:    /api/s?debug=1   (memeriksa koneksi database, tidak menampilkan rahasia)

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const plain = t => String(t == null ? '' : t).replace(/<[^>]*>/g, ' ').replace(/[*_~`#>]/g, '').replace(/\s+/g, ' ').trim();
const money = n => 'Rp ' + String(Math.round(+n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

function jwtInfo(v) {
  const p = String(v).split('.');
  if (p.length !== 3) return null;
  try { const j = JSON.parse(Buffer.from(p[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); return j && j.role ? { role: j.role, ref: j.ref || '' } : null } catch (e) { return null }
}
// Daftar pasangan URL + kunci Supabase dari environment variable proyek.
// Kunci JWT dipasangkan dengan proyeknya sendiri lewat "ref", jadi aman walau ada dua proyek database.
// Bisa juga diatur manual dengan JB_SB_URL dan JB_SB_KEY.
function candidates() {
  const env = process.env, out = [], seen = new Set();
  const rank = n => (/(^|_)A(_|$)/i.test(n) ? 0 : /(^|_)B(_|$)/i.test(n) ? 2 : 1);
  const add = (url, key, role, from) => { url = String(url || '').trim().replace(/\/+$/, ''); key = String(key || '').trim(); const sig = url + '|' + key.slice(-12); if (!url || !key || seen.has(sig)) return; seen.add(sig); out.push({ url, key, role, from, sig }) };
  if (env.JB_SB_URL && env.JB_SB_KEY) add(env.JB_SB_URL, env.JB_SB_KEY, 'manual', 'JB_SB_URL');
  const urls = [], keys = [];
  Object.keys(env).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).forEach(k => {
    const v = String(env[k] || '').trim(), m = /^https:\/\/([a-z0-9-]+)\.supabase\.(co|in|net)\/?$/i.exec(v);
    if (m) { urls.push({ k, url: v, ref: m[1].toLowerCase() }); return }
    const j = jwtInfo(v);
    if (j && (j.role === 'service_role' || j.role === 'anon')) { keys.push({ k, key: v, role: j.role, ref: String(j.ref).toLowerCase() }); return }
    const s = /^sb_(secret|publishable)_[A-Za-z0-9_-]{10,}$/.exec(v);
    if (s) keys.push({ k, key: v, role: s[1] === 'secret' ? 'service_role' : 'anon', ref: '' });
  });
  keys.sort((a, b) => (a.role === 'service_role' ? 0 : 1) - (b.role === 'service_role' ? 0 : 1));
  keys.forEach(x => {
    if (x.ref) { const u = urls.find(u => u.ref === x.ref); add(u ? u.url : 'https://' + x.ref + '.supabase.co', x.key, x.role, x.k) }
    else urls.forEach(u => add(u.url, x.key, x.role, x.k));
  });
  return out.slice(0, 12);
}
let PICK = '';
// Mencari toko di semua pasangan, lalu mengingat pasangan yang benar untuk permintaan berikutnya.
async function findShop(pairs, slug) {
  const path = 'jb_rows?select=data&kind=eq.shopinfo&data->>slug=eq.' + encodeURIComponent(slug) + '&limit=1';
  const hit = pairs.find(p => p.sig === PICK);
  if (hit) { try { const r = await q(hit, path); if (r.length) return { cfg: hit, info: r[0].data } } catch (e) {} }
  const res = await Promise.all(pairs.map(p => q(p, path).then(r => ({ p, r }), err => ({ p, err }))));
  const f = res.find(x => x.r && x.r.length);
  if (f) { PICK = f.p.sig; return { cfg: f.p, info: f.r[0].data } }
  const ok = res.find(x => x.r);
  if (ok) return { cfg: ok.p, info: null };
  const e = new Error('db'); e.st = (res[0] && res[0].err && res[0].err.st) || 0; throw e;
}
async function q(cfg, path) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 9000);
  try {
    const r = await fetch(cfg.url + '/rest/v1/' + path, { headers: { apikey: cfg.key, Authorization: 'Bearer ' + cfg.key }, signal: c.signal });
    if (!r.ok) { const e = new Error('db ' + r.status); e.st = r.status; throw e }
    return await r.json();
  } finally { clearTimeout(t) }
}
const enc = encodeURIComponent;
const SEL = 'select=id,uid:data->>uid,game:data->>game,price:data->>price,status:data->>status,code:data->>code,desc:data->>desc,type:data->>type,bind:data->>bind,warranty:data->>warranty,n:data->>n,app:data->app,pl:data->pl,tzp:data->tzp';

// Deteksi otomatis isi stock: jenis, harga, diskon, status, pilihan paket.
function detect(x) {
  const sold = x.status === 'sold';
  let kind = 'akun', kl = 'Akun game', price = +x.price || 0, old = 0, from = false, opts = [], desc = plain(x.desc);
  if (x.app) {
    kind = 'app'; kl = 'Aplikasi';
    const pk = (x.app.pk || []).filter(p => p && +p.p > 0);
    if (pk.length) { const m = pk.reduce((a, b) => (+b.p < +a.p ? b : a)); price = +m.p; old = +m.o > +m.p ? +m.o : 0; from = pk.length > 1; opts = pk.map(p => [plain(p.n) || 'Paket', +p.p]) }
    desc = plain(x.app.tag || x.app.d || x.desc);
  } else if (x.pl) {
    kind = 'pl'; kl = 'Price list';
    const rows = (x.pl.sec || []).flatMap(s => (s.r || []).filter(r => +r[0] > 0).map(r => [plain(r[1]) + (x.pl.u && !/[a-z]/i.test(String(r[1])) ? ' ' + x.pl.u : ''), +r[0]]));
    if (rows.length) { price = Math.min(...rows.map(r => r[1])); from = rows.length > 1; opts = rows }
  } else if (x.tzp) { kind = 'tzp'; kl = plain(x.tzp.k) || 'Produk'; desc = plain(x.tzp.n) || desc }
  const tags = [];
  if (kind === 'akun') { if (x.type) tags.push(plain(x.type)); if (x.bind) tags.push(plain(x.bind)) }
  return { kind, kl, title: plain(x.game) || 'Produk', code: plain(x.code), price, old, off: old > price ? Math.round((1 - price / old) * 100) : 0, from, sold, tags, desc, warranty: kind === 'akun' ? plain(x.warranty) : '', opts: opts.slice(0, 12), n: +x.n || 0 };
}
function waNum(v) { let d = String(v || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '62' + d.slice(1); if (d.startsWith('8')) d = '62' + d; return d.length >= 9 ? d : '' }

function shell(o) {
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(o.title)}</title><meta name="description" content="${esc(o.desc)}"><meta name="robots" content="${o.index ? 'index,follow' : 'noindex'}"><meta name="theme-color" content="#0d0f14">
<meta property="og:type" content="${o.product ? 'product' : 'website'}"><meta property="og:site_name" content="${esc(o.site)}"><meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.desc)}"><meta property="og:url" content="${esc(o.url)}"><meta property="og:locale" content="id_ID">
${o.image ? `<meta property="og:image" content="${esc(o.image)}"><meta property="og:image:secure_url" content="${esc(o.image)}"><meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(o.title)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(o.image)}">` : '<meta name="twitter:card" content="summary">'}
<meta name="twitter:title" content="${esc(o.title)}"><meta name="twitter:description" content="${esc(o.desc)}">${o.price ? `<meta property="product:price:amount" content="${o.price}"><meta property="product:price:currency" content="IDR"><meta property="product:availability" content="${o.sold ? 'out of stock' : 'in stock'}">` : ''}
<style>
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:#0d0f14;color:#e9ecf2;font:500 15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.w{max-width:560px;margin:0 auto;padding:16px 16px 120px}
.st{display:flex;align-items:center;gap:11px;margin-bottom:14px}.av{flex:none;width:44px;height:44px;border-radius:50%;background:#232733;display:grid;place-items:center;font-weight:800;font-size:19px;color:#ffd23a;overflow:hidden}.av img{width:100%;height:100%;object-fit:cover}
.st b{display:block;font-size:16px;line-height:1.2;color:#fff}.st small{display:block;font-size:12.5px;color:#98a1b2}
.vf{margin-left:auto;flex:none;display:inline-flex;align-items:center;gap:5px;padding:6px 10px;border-radius:99px;background:rgba(40,200,120,.14);color:#6ff0ae;font-weight:700;font-size:12px;box-shadow:inset 0 0 0 1px rgba(60,220,140,.4)}
.ph{position:relative;border-radius:16px;overflow:hidden;background:#171a22;aspect-ratio:1200/630;box-shadow:0 0 0 1px #2a2f3c,0 18px 40px -20px #000}.ph img{display:block;width:100%;height:100%;object-fit:cover}.ph.nf{display:grid;place-items:center;background:radial-gradient(circle at 30% 20%,#ffe27a,#ff9a1f 45%,#b8410b)}.ph.nf::after{content:attr(data-l);font:900 120px/1 system-ui,sans-serif;color:rgba(255,255,255,.9);text-shadow:0 6px 0 rgba(90,30,0,.45)}
.bd{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:8px;font-weight:800;font-size:12px;letter-spacing:.06em}
.ok{background:rgba(40,200,120,.16);color:#6ff0ae}.no{background:rgba(240,60,80,.18);color:#ff9aa8}.kd{background:#232733;color:#c9d0dd}
.row{display:flex;flex-wrap:wrap;gap:7px;margin:16px 0 8px}
h1{margin:0;font-size:25px;line-height:1.2;color:#fff;letter-spacing:-.01em;overflow-wrap:anywhere}
.pl{margin-top:14px;font-size:12.5px;font-weight:700;letter-spacing:.08em;color:#98a1b2;text-transform:uppercase}
.pr{display:flex;align-items:baseline;flex-wrap:wrap;gap:6px 12px}.pr b{font-size:36px;line-height:1.15;font-weight:800;color:#ffd23a;font-variant-numeric:tabular-nums}.pr s{color:#98a1b2;font-size:16px}.pr i{font-style:normal;padding:3px 8px;border-radius:7px;background:#e0122c;color:#fff;font-weight:800;font-size:13px}
.sold .pr b{color:#98a1b2}
.bx{margin-top:16px;padding:14px;border-radius:14px;background:#151821;box-shadow:inset 0 0 0 1px #262b37}.bx h2{margin:0 0 8px;font-size:12.5px;letter-spacing:.08em;text-transform:uppercase;color:#98a1b2}
.bx p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:#d5dae4}
.op{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid #232733}.op:first-of-type{border-top:0}.op span{min-width:0;overflow-wrap:anywhere}.op b{flex:none;color:#fff;font-variant-numeric:tabular-nums}
.tr{display:grid;gap:9px}.tr div{display:flex;gap:10px;align-items:flex-start;color:#d5dae4;font-size:14px}.tr svg{flex:none;width:19px;height:19px;margin-top:1px;color:#6ff0ae}
.cta{position:fixed;left:0;right:0;bottom:0;padding:12px 16px max(12px,env(safe-area-inset-bottom));background:linear-gradient(180deg,rgba(13,15,20,0),#0d0f14 34%)}.cta div{max-width:560px;margin:0 auto;display:flex;gap:9px}
a.b{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;min-height:50px;padding:0 14px;border-radius:13px;font-weight:800;font-size:15px;text-decoration:none;text-align:center}
a.wa{background:#1fbf5f;color:#04200f}a.sh{flex:0 0 auto;background:#232733;color:#fff}a.off{background:#232733;color:#98a1b2}
a:focus-visible{outline:3px solid #ffd23a;outline-offset:2px}
.ft{margin-top:18px;font-size:12px;color:#7b8496;text-align:center}
.em{padding:70px 10px;text-align:center}.em b{display:block;font-size:20px;color:#fff;margin-bottom:6px}
</style></head><body><main class="w${o.sold ? ' sold' : ''}">${o.body}</main></body></html>`;
}
const CHK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

function sendImage(res, dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(String(dataUrl || ''));
  if (!m) return false;
  const buf = Buffer.from(m[2], 'base64');
  res.statusCode = 200; res.setHeader('Content-Type', m[1]); res.setHeader('Content-Length', buf.length);
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800'); res.end(buf); return true;
}
function html(res, code, o, cache) { res.statusCode = code; res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', cache || 'public, max-age=0, s-maxage=60, stale-while-revalidate=600'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.end(shell(o)) }

export default async function handler(req, res) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() === 'http' ? 'http' : 'https';
  const origin = proto + '://' + host;
  const u = new URL(req.url || '/', origin), P = u.searchParams;
  const pairs = candidates();
  if (P.get('debug')) {
    const path = 'jb_rows?select=id&kind=eq.shopinfo&limit=1';
    const test = await Promise.all(pairs.map(p => q(p, path).then(r => ({ host: p.url.replace(/^https?:\/\/([a-z0-9]{4})[a-z0-9-]*/i, '$1…'), role: p.role, env: p.from, db: 'ok', toko: r.length > 0 }), e => ({ host: p.url.replace(/^https?:\/\/([a-z0-9]{4})[a-z0-9-]*/i, '$1…'), role: p.role, env: p.from, db: 'error ' + (e.st || e.name) }))));
    res.statusCode = 200; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ pasangan: pairs.length, hasil: test, siap: test.some(t => t.toko) }, null, 1));
  }
  const slug = String(P.get('t') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
  const code = String(P.get('c') || '').slice(0, 80);
  const wantImg = !!P.get('img');
  const miss = (title, text) => html(res, 404, { title, desc: text, site: 'Toko', url: origin + u.pathname, index: false, body: `<div class="em"><b>${esc(title)}</b>${esc(text)}</div>` }, 'public, max-age=0, s-maxage=30');
  if (!slug || !code) return miss('Link tidak lengkap', 'Minta link baru ke penjual.');
  if (!pairs.length) return miss('Preview belum aktif', 'Server belum terhubung ke database toko.');
  try {
    const { cfg, info } = await findShop(pairs, slug);
    if (!info || !info.uid) return miss('Toko tidak ditemukan', 'Periksa lagi link yang kamu terima.');
    if (info.active === false || (info.exp && info.exp < Date.now())) return miss('Toko sedang tidak aktif', 'Hubungi penjual untuk info stock terbaru.');
    let rows = await q(cfg, 'jb_rows?' + SEL + '&kind=eq.shop&id=eq.' + enc(code) + '&data->>uid=eq.' + enc(info.uid) + '&limit=1');
    if (!rows.length) rows = await q(cfg, 'jb_rows?' + SEL + '&kind=eq.shop&data->>code=eq.' + enc(code) + '&data->>uid=eq.' + enc(info.uid) + '&limit=1');
    const x = rows[0];
    if (wantImg) {
      if (x) {
        const pv = await q(cfg, 'jb_rows?select=p:data->>p&kind=eq.shop&id=eq.' + enc(x.id + '~pv') + '&limit=1').catch(() => []);
        if (pv[0] && sendImage(res, pv[0].p)) return;
        const th = await q(cfg, 'jb_rows?select=i:data->img->>0&kind=eq.shop&id=eq.' + enc(x.id) + '&limit=1').catch(() => []);
        if (th[0] && sendImage(res, th[0].i)) return;
      }
      if (sendImage(res, info.avatar)) return;
      res.statusCode = 404; res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30'); return res.end('no image');
    }
    const store = plain(info.store) || 'Toko', shopUrl = origin + '/?' + slug;
    if (!x) return miss('Stock tidak ditemukan', 'Stock ini mungkin sudah dihapus. Lihat stock lain di ' + store + '.');
    const d = detect(x), v = String(P.get('v') || '').replace(/[^a-z0-9]/gi, '').slice(0, 16);
    const self = origin + '/api/s?t=' + slug + '&c=' + enc(code) + (v ? '&v=' + v : '');
    const pvq = await q(cfg, 'jb_rows?select=id&kind=eq.shop&id=eq.' + enc(x.id + '~pv') + '&limit=1').catch(() => []);
    const hasImg = pvq.length > 0 || +x.n > 0 || /^data:image\/(jpeg|png|webp);base64,/.test(String(info.avatar || ''));
    const image = hasImg ? origin + '/api/s?t=' + slug + '&c=' + enc(code) + '&img=1' + (v ? '&v=' + v : '') : '';
    const priceTxt = d.price > 0 ? (d.from ? 'Mulai ' : '') + money(d.price) : 'Tanya harga';
    const title = clip((d.sold ? 'SOLD · ' : '') + d.title + ' · ' + priceTxt, 80);
    const desc = clip([d.sold ? 'Sudah terjual' : 'Ready stock', d.code ? 'Kode ' + d.code : '', ...d.tags, d.off ? 'Hemat ' + d.off + '%' : '', store + (info.verified ? ' ✓ terverifikasi' : '')].filter(Boolean).join(' · ') + '. Ketuk untuk lihat foto dan detail.', 190);
    const wa = waNum(info.wa);
    const waText = 'Halo kak, saya mau tanya ' + d.title + (d.code ? ' (kode ' + d.code + ')' : '') + (d.price > 0 ? ' harga ' + money(d.price) : '') + '. Masih ada?\n' + self;
    const deep = shopUrl + (d.kind === 'app' || d.kind === 'pl' ? '#nx=' + enc(d.code || x.id) : '');
    const av = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(info.avatar || '')) ? `<img src="${info.avatar}" alt="">` : esc(store.slice(0, 1).toUpperCase());
    const body = `<div class="st"><span class="av">${av}</span><span><b>${esc(store)}</b><small>${esc(host)}</small></span>${info.verified ? `<span class="vf">${CHK}Terverifikasi</span>` : ''}</div>
<div class="ph${image ? '' : ' nf'}" data-l="${esc(d.title.slice(0, 1).toUpperCase())}">${image ? `<img src="${esc(image)}" alt="${esc('Preview ' + d.title)}" width="1200" height="630" onerror="this.parentNode.classList.add('nf');this.remove()">` : ''}</div>
<div class="row"><span class="bd ${d.sold ? 'no' : 'ok'}">${d.sold ? 'SOLD' : '● READY'}</span><span class="bd kd">${esc(d.kl.toUpperCase())}</span>${d.code ? `<span class="bd kd">KODE ${esc(d.code)}</span>` : ''}${d.tags.map(t => `<span class="bd kd">${esc(t.toUpperCase())}</span>`).join('')}</div>
<h1>${esc(d.title)}</h1>
<div class="pl">${d.sold ? 'Terjual seharga' : d.from ? 'Mulai dari' : 'Harga'}</div><div class="pr"><b>${d.price > 0 ? esc(money(d.price)) : 'Tanya penjual'}</b>${d.off ? `<s>${esc(money(d.old))}</s><i>-${d.off}%</i>` : ''}</div>
${d.opts.length > 1 ? `<section class="bx"><h2>Pilihan</h2>${d.opts.map(o => `<div class="op"><span>${esc(o[0])}</span><b>${esc(money(o[1]))}</b></div>`).join('')}</section>` : ''}
${d.desc ? `<section class="bx"><h2>Keterangan</h2><p>${esc(clip(d.desc, 900))}</p></section>` : ''}
<section class="bx"><h2>Kenapa bisa dipercaya</h2><div class="tr"><div>${CHK}<span>Data ini diambil langsung dari etalase ${esc(store)}, bukan diketik ulang.</span></div><div>${CHK}<span>Harga dan status ${d.sold ? 'terjual' : 'tersedia'} mengikuti data toko saat halaman dibuka.</span></div>${d.warranty ? `<div>${CHK}<span>Garansi: ${esc(clip(d.warranty, 160))}</span></div>` : ''}${info.verified ? `<div>${CHK}<span>Toko berstatus terverifikasi.</span></div>` : ''}</div></section>
<p class="ft">Selalu transaksi lewat kontak resmi toko di halaman ini.</p>
<nav class="cta"><div>${d.sold ? `<a class="b off" href="${esc(shopUrl)}">Stock ini sudah terjual · lihat stock lain</a>` : (wa ? `<a class="b wa" href="https://wa.me/${wa}?text=${enc(waText)}" rel="noopener">Beli lewat WhatsApp</a>` : '') + `<a class="b sh" href="${esc(deep)}">Lihat toko</a>`}</div></nav>`;
    return html(res, 200, { title, desc, site: store, url: self, image, product: true, price: d.price > 0 ? Math.round(d.price) : 0, sold: d.sold, index: false, body });
  } catch (e) {
    return html(res, 502, { title: 'Preview stock', desc: 'Gagal memuat data toko. Coba lagi sebentar.', site: 'Toko', url: origin + u.pathname, index: false, body: '<div class="em"><b>Gagal memuat</b>Coba muat ulang halaman ini sebentar lagi.</div>' }, 'no-store');
  }
}
