/* JBKu · perangkat tersimpan
   Kalau sesi habis, HP yang sudah pernah login dengan "ingat saya" meminta sesi baru ke /api/device
   tanpa mengetik password. Kunci perangkat ada di cookie HttpOnly, jadi tidak terlihat dari berkas ini.
   Yang disimpan di localStorage (jbku_acc_dev) hanya penanda: akun mana yang pernah didaftarkan. */
(() => {
'use strict';
if (document.documentElement.classList.contains('jbweb')) return;
if (typeof App === 'undefined' || typeof Auth === 'undefined' || typeof Accts === 'undefined' || !window.JBS || window.JBDevice) return;
const K = 'jbku_acc_dev', WEEK = 7 * 864e5, D = document;
const get = () => { try { const m = JSON.parse(localStorage.getItem(K)); return m && m.ids ? m : { ids: {}, last: '', auto: false }; } catch (e) { return { ids: {}, last: '', auto: false }; } };
const put = m => { try { localStorage.setItem(K, JSON.stringify(m)); } catch (e) {} };
const clear = id => { const m = get(); delete m.ids[id]; if (m.last === id) m.last = ''; put(m); };
const sess = () => { try { return JSON.parse(localStorage.getItem('jbku_s')) || null; } catch (e) { return null; } };
const me = () => { try { return State.user; } catch (e) { return null; } };

async function call(body, ms) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms || 9000);
  try {
    const r = await JBS.post('/api/device', body, ac.signal);
    let d = null; try { d = await r.json(); } catch (e) {}
    return { st: r.status, d: d || {} };
  } catch (e) { return { st: 0, d: {} }; }
  finally { clearTimeout(t); }
}

/* daftarkan / perpanjang perangkat setelah berhasil masuk */
let busy = false;
async function register(u) {
  if (busy || !u || u.role === 'admin' || !JBS.has()) return;
  const s = sess(), m = get();
  if (!s || s.uid !== u.id || s.exp - Date.now() < 2 * 864e5) return;      // tanpa "ingat saya": tidak disimpan
  if (m.ids[u.id] && Date.now() - m.ids[u.id] < WEEK) return;
  busy = true;
  try {
    const r = await call({ act: 'register', dev: Dev.id(), name: Dev.label() });
    if (r.st === 200 && r.d.ok && me() && me().id === u.id) { const n = get(); n.ids[u.id] = Date.now(); n.last = u.id; n.auto = true; put(n); }
  } finally { busy = false; }
}

/* masuk memakai perangkat tersimpan */
async function use(uid) {
  const r = await call({ act: 'use', uid, dev: Dev.id() });
  if (r.st === 401 && r.d.gone) { clear(uid); return false; }
  if (r.st !== 200 || !r.d.token || !r.d.user || r.d.user.id !== uid) return false;
  if (me()) return true;
  const u = r.d.user, i = Store.users.findIndex(x => x.id === uid);
  if (i < 0) Store.users.push(u);
  else {
    const l = Store.users[i];
    let clean = false; try { const h = Cloud.hs(l); clean = !Cloud.h.users[uid] || h === Cloud.h.users[uid] || h === Cloud.hs(u); } catch (e) {}
    if (clean) Store.users[i] = u;                                           // tidak ada perubahan lokal yang belum terkirim
    else for (const f of ['salt', 'hash', 'iter', 'active', 'exp', 'maxDev', 'role', 'username']) if (f in u) l[f] = u[f]; else delete l[f];
  }
  try { Cloud.h.users[uid] = Cloud.hs(u); Cloud.saveH(); } catch (e) {}
  try { await Store._put('users', Store.users); } catch (e) {}
  JBS.set(r.d.token);
  localStorage.setItem('jbku_s', JSON.stringify({ uid, exp: Date.now() + 3650 * 864e5, t: Auth.rnd(8) }));
  const cur = Auth.session();
  if (!cur) { JBS.drop(uid); localStorage.removeItem('jbku_s'); return false; }
  try { Dev.hit(cur, true); } catch (e) {}
  App.enter(cur, true);
  return true;
}

/* tanda kecil di layar login selama mencoba; form password tetap bisa dipakai */
function note(on) {
  let n = D.getElementById('jbDevNote');
  if (!on) { if (n) n.remove(); return; }
  if (n) return;
  n = D.createElement('div'); n.id = 'jbDevNote'; n.setAttribute('role', 'status');
  n.textContent = 'Masuk dengan perangkat tersimpan…';
  n.style.cssText = 'position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:99999;background:#14233a;color:#fff;font:600 14px/1.4 system-ui,sans-serif;padding:11px 18px;border-radius:99px;white-space:nowrap';
  D.body.append(n);
}
let trying = false;
async function attempt(uid) {
  if (trying || me()) return false;
  trying = true; note(true);
  try { return await use(uid); } catch (e) { console.warn('jbku-device', e); return false; }
  finally { trying = false; note(false); }
}
async function auto() {
  const m = get();
  if (!m.auto || !m.last || !m.ids[m.last] || me() || Auth.session() || navigator.onLine === false) return;
  // pengaman: maksimal 3 kali per 10 menit, supaya tidak berputar kalau server terus menolak sesi
  let h = []; try { h = (JSON.parse(sessionStorage.getItem('jb_dev_try')) || []).filter(t => Date.now() - t < 6e5); } catch (e) {}
  if (h.length >= 3) return;
  h.push(Date.now()); try { sessionStorage.setItem('jb_dev_try', JSON.stringify(h)); } catch (e) {}
  attempt(m.last);
}

const forget = id => {
  if (!id || !get().ids[id]) return;
  clear(id);
  try { fetch('/api/device', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ act: 'forget', uid: id }) }).catch(() => {}); } catch (e) {}
};

const _enter = App.enter; App.enter = function (u) { const r = _enter.apply(this, arguments); try { if (u && u.role !== 'admin') { const m = get(); if (m.ids[u.id]) { m.last = u.id; m.auto = true; put(m); } setTimeout(() => register(u), 2500); } } catch (e) {} return r; };
const _show = App.showLogin; App.showLogin = function () { const r = _show.apply(this, arguments); auto(); return r; };
const _out = Auth.logout; Auth.logout = function () { const s = sess(); const r = _out.apply(this, arguments); if (s && s.uid) forget(s.uid); return r; };
const _sw = Auth.switch; Auth.switch = function () { const m = get(); m.auto = false; put(m); return _sw.apply(this, arguments); };
const _fg = Accts.forget; Accts.forget = function (id) { forget(id); return _fg.apply(this, arguments); };
const _rd = Accts.render; Accts.render = function () {
  const r = _rd.apply(this, arguments);
  try { const m = get(); D.querySelectorAll('#accts [data-acc]').forEach(b => { if (m.ids[b.dataset.acc] && !b.querySelector('.ready')) { const s = D.createElement('span'); s.className = 'ready'; s.textContent = '⚡ Masuk cepat'; b.insertBefore(s, b.querySelector('.x')); } }); } catch (e) {}
  return r;
};
D.addEventListener('click', async e => {
  const a = e.target.closest && e.target.closest('[data-acc]');
  if (!a || e.target.closest('[data-forget]')) return;
  const id = a.dataset.acc;
  if (!get().ids[id] || Accts.valid(id)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (await attempt(id)) return;
  if (me()) return;
  const it = Accts.list().find(x => x.id === id), un = D.getElementById('lUser'), pw = D.getElementById('lPass');
  if (it && un) un.value = it.un;
  if (pw) { pw.value = ''; pw.focus(); }
  UI.toast(get().ids[id] ? 'Server belum terjangkau. Coba lagi atau masukkan password' : 'Masukkan password sekali untuk perangkat ini', 'err');
  Accts.render();
}, true);

/* ---------- Akun > Perangkat saya ---------- */
const when = t => new Date(t).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function open() {
  UI.sheet({
    title: 'Perangkat saya',
    html: '<p class="hint">Perangkat di bawah ini bisa masuk tanpa mengetik password. Berlaku 90 hari sejak terakhir dipakai.</p><div data-dl><p class="hint">Memuat…</p></div><p class="hint">HP hilang? Hapus dari daftar, lalu ganti password supaya sesi yang masih terbuka di HP itu ikut berakhir.</p>',
    onMount: ov => {
      const box = ov.querySelector('[data-dl]');
      const load = async () => {
        const r = await call({ act: 'list' });
        if (r.st !== 200) { box.innerHTML = '<p class="hint">Daftar belum bisa dimuat. Cek internet lalu buka lagi.</p>'; return; }
        const l = r.d.list || [];
        box.innerHTML = r.d.admin ? '<p class="hint">Akun admin selalu memakai password.</p>' : l.length ? l.map(x => '<div class="mi" style="display:flex;align-items:center;gap:12px"><span style="flex:1"><b style="font-weight:700">' + esc(x.name) + (x.cur ? ' · perangkat ini' : '') + '</b><small style="display:block">Terakhir ' + esc(when(x.last)) + '</small></span><button type="button" class="btn glassy press" style="width:auto;flex:none" data-rv="' + esc(x.id) + '">Hapus</button></div>').join('') : '<p class="hint">Belum ada. Centang "ingat saya" saat login.</p>';
      };
      box.addEventListener('click', async e => {
        const b = e.target.closest('[data-rv]'); if (!b) return;
        b.disabled = true;
        const cur = b.closest('.mi').textContent.includes('perangkat ini'), r = await call({ act: 'revoke', id: b.dataset.rv });
        if (r.st === 200) { if (cur && me()) { const m = get(); m.ids[me().id] = 0; delete m.ids[me().id]; put(m); } UI.toast('Perangkat dihapus'); load(); }
        else { b.disabled = false; UI.toast('Gagal menghapus. Coba lagi', 'err'); }
      });
      load();
    }
  });
}
try {
  Actions.jbDevices = open;
  const _ak = Views.akun; Views.akun = function () {
    let h = _ak.apply(this, arguments);
    if (me() && typeof h === 'string' && h.includes('<div class="menu glass">') && !h.includes('data-act="jbDevices"'))
      h = h.replace('<div class="menu glass">', '<div class="menu glass"><button class="mi press" data-act="jbDevices"><span class="ic">' + ic('lock') + '</span><span style="flex:1"><b style="font-weight:700">Perangkat saya</b><small>Perangkat yang bisa masuk tanpa password</small></span><span class="ch">' + ic('chev') + '</span></button>');
    return h;
  };
} catch (e) { console.warn('jbku-device menu', e); }

window.JBDevice = { open };
const lg = D.getElementById('login');
if (me()) { setTimeout(() => register(me()), 2500); try { App.refresh(); } catch (e) {} }
else if (lg && !lg.hidden) { try { Accts.render(); } catch (e) {} auto(); }
})();
