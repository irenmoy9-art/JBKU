// JBKu · perangkat tersimpan (Vercel Edge Function)
// Perangkat yang sudah pernah login dengan password boleh meminta sesi baru tanpa password.
//   - Kunci perangkat: 32 byte acak, disimpan di cookie HttpOnly (tidak bisa dibaca JavaScript).
//   - Database hanya menyimpan hash-nya, di jb_rows kind=devkeys. sb.js menolak member membaca/menulis kind ini.
//   - Admin tidak didaftarkan: admin selalu memakai password.
//   - Gugur otomatis bila: 90 hari tidak dipakai, password diganti, akun nonaktif/kedaluwarsa/diblokir,
//     atau perangkat dihapus dari daftar login (logins).
import { ipOf, limited } from './_jbgate.js';
import { cors, json, secret, db, inList, readToken, issueFor, credTag } from './_jbauth.js';

export const config = { runtime: 'edge' };

const KIND = 'devkeys';
const DAYS = 90;
const LIFE = DAYS * 864e5;
const MAX_KEYS = 5;
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
const rnd = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const same = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const cname = async (uid) => '__Secure-jbd_' + (await sha('dev|' + uid)).slice(0, 16);
const setc = (name, val, age) => `${name}=${val}; Max-Age=${age}; Path=/api/device; HttpOnly; Secure; SameSite=Strict`;
function readc(req, name) {
  for (const p of (req.headers.get('cookie') || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i).trim() === name) {
      const m = /^([0-9a-f]{16})\.([0-9a-f]{64})$/.exec(p.slice(i + 1).trim());
      return m ? { k: m[1], s: m[2] } : null;
    }
  }
  return null;
}

async function q(params, opt) {
  const r = await db('jb_rows?' + new URLSearchParams(params), opt);
  if (!r.ok) throw new Error('db ' + r.status);
  return opt ? null : r.json();
}
const rowsOf = async (uid) => (await q({ select: 'id,data', kind: 'eq.' + KIND, 'data->>uid': 'eq.' + uid, limit: '50' })).filter((x) => x && x.data && String(x.data.uid) === uid);
const drop = async (ids) => { if (ids.length) await q({ kind: 'eq.' + KIND, id: inList(ids) }, { method: 'DELETE' }); };
async function save(id, data) {
  await q({ on_conflict: 'kind,id' }, {
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify([{ kind: KIND, id, data }]),
  });
}
async function userOf(uid) {
  const r = await q({ select: 'id,data', kind: 'eq.users', id: 'eq.' + uid, limit: '1' });
  return r[0] && r[0].data ? { ...r[0].data, id: uid } : null;
}
const banned = (d) => !!(d.jban && (!d.jban.until || d.jban.until > Date.now()));
const usable = (d) => !!(d && d.active && d.role !== 'admin' && !(d.exp && d.exp <= Date.now()) && !banned(d));
const live = (x) => x.data.last + LIFE > Date.now();
async function match(req, uid, rows) {
  const c = readc(req, await cname(uid));
  if (!c) return null;
  const row = rows.find((x) => x.id === uid + '_' + c.k);
  return row && same(row.data.h, await sha(c.s)) ? row : null;
}

export default async function handler(req) {
  const c = cors(req);
  if (!c.ok) return json(403, { error: 'origin ditolak' });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: c.h });
  const H = { ...c.h, 'cache-control': 'no-store' };
  if (req.method !== 'POST') return json(405, { error: 'metode ditolak' }, H);
  if (!/^application\/json/i.test(req.headers.get('content-type') || '')) return json(415, { error: 'format ditolak' }, H);
  if (limited('dev|' + ipOf(req), 30)) return json(429, { error: 'Terlalu banyak permintaan' }, { ...H, 'retry-after': '60' });
  if (!secret()) return json(503, { error: 'Server belum diatur' }, H);
  let b;
  try { const t = await req.text(); b = t.length < 2000 ? JSON.parse(t) : null; } catch (e) { b = null; }
  if (!b || typeof b !== 'object') return json(400, { error: 'Data tidak valid' }, H);
  try { return await run(req, b, H); }
  catch (e) { return json(502, { error: 'Database tidak terjangkau' }, H); }
}

async function run(req, b, H) {
  // ---- tanpa sesi: dibuktikan dengan cookie perangkat ----
  if (b.act === 'use' || b.act === 'forget') {
    const uid = String(b.uid || '');
    if (!uid || uid.length > 120) return json(400, { error: 'Data tidak valid' }, H);
    const name = await cname(uid);
    const rows = readc(req, name) ? await rowsOf(uid) : [];
    const row = await match(req, uid, rows);
    const gone = async () => {
      if (row) await drop([row.id]);
      return json(401, { gone: 1, error: 'Perangkat perlu login dengan password.' }, { ...H, 'set-cookie': setc(name, '', 0) });
    };
    if (b.act === 'forget') { await gone(); return json(200, { ok: true }, { ...H, 'set-cookie': setc(name, '', 0) }); }
    if (!row || !live(row) || row.data.dev !== String(b.dev || '')) return gone();
    const d = await userOf(uid);
    if (!usable(d) || row.data.c !== (await credTag(d))) return gone();
    // perangkat dihapus admin / dipindah ke HP lain: tidak boleh masuk otomatis
    const lg = await q({ select: 'id', kind: 'eq.logins', id: 'eq.' + uid + '_' + row.data.dev, 'data->>uid': 'eq.' + uid, limit: '1' });
    if (!lg.length) return gone();
    await save(row.id, { ...row.data, last: Date.now() });
    const ck = readc(req, name);
    return json(200, { ok: true, token: await issueFor(d, true), user: d }, { ...H, 'set-cookie': setc(name, ck.k + '.' + ck.s, DAYS * 86400) });
  }

  // ---- wajib sesi yang masih sah ----
  const s = await readToken(req.headers.get('x-jb-sess') || '');
  if (!s) return json(401, { error: 'Sesi habis' }, H);
  const uid = String(s.u), d = await userOf(uid);
  if (!d || !d.active || (await credTag(d)) !== s.c) return json(401, { error: 'Sesi habis' }, H);
  if (d.role === 'admin') return b.act === 'list' ? json(200, { ok: true, admin: 1, list: [] }, H) : json(403, { error: 'Admin selalu memakai password' }, H);
  const rows = await rowsOf(uid), mine = await match(req, uid, rows);

  if (b.act === 'list') {
    return json(200, { ok: true, list: rows.filter(live).sort((x, y) => y.data.last - x.data.last).map((x) => ({ id: x.id, name: x.data.name, at: x.data.at, last: x.data.last, cur: !!mine && x.id === mine.id })) }, H);
  }
  if (b.act === 'revoke') {
    const t = rows.find((x) => x.id === String(b.id || ''));
    if (t) await drop([t.id]);
    return json(200, { ok: true }, mine && t && t.id === mine.id ? { ...H, 'set-cookie': setc(await cname(uid), '', 0) } : H);
  }
  if (b.act === 'register') {
    if (!usable(d)) return json(403, { error: 'Akun tidak aktif' }, H);
    const dev = String(b.dev || '');
    if (!/^[\w-]{4,40}$/.test(dev)) return json(400, { error: 'Data tidak valid' }, H);
    const now = Date.now(), k = rnd(8), key = rnd(32);
    await save(uid + '_' + k, { uid, dev, name: String(b.name || 'Perangkat').replace(/[<>&"'\u0000-\u001f]/g, '').slice(0, 40) || 'Perangkat', h: await sha(key), c: await credTag(d), at: mine ? mine.data.at : now, last: now });
    // buang: kunci lama perangkat ini, yang kedaluwarsa, dan kelebihan di atas batas
    const keep = rows.filter((x) => live(x) && x.data.dev !== dev).sort((x, y) => y.data.last - x.data.last).slice(0, MAX_KEYS - 1);
    await drop(rows.filter((x) => !keep.includes(x)).map((x) => x.id));
    return json(200, { ok: true }, { ...H, 'set-cookie': setc(await cname(uid), k + '.' + key, DAYS * 86400) });
  }
  return json(400, { error: 'Data tidak valid' }, H);
}
