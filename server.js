// rufree — a small group-availability scheduler.
// Zero dependencies: Node 22+ (node:http, node:sqlite, node:crypto).
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');

const LIMITS = {
  titleLen: 120,
  nameLen: 40,
  maxDays: 62,
  maxPeople: 300,
  bodyBytes: 64 * 1024,
  createsPerHour: 40,
};

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'rufree.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    admin_hash TEXT NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('dates','days')),
    days TEXT NOT NULL,
    start_min INTEGER NOT NULL,
    end_min INTEGER NOT NULL,
    slot_min INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    slots TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL,
    UNIQUE (event_id, name_key)
  );
  CREATE INDEX IF NOT EXISTS people_token ON people (event_id, token_hash);
`);
// migration: "maybe" slots (added after first release)
if (!db.prepare("SELECT 1 FROM pragma_table_info('people') WHERE name = 'maybe'").get()) {
  db.exec("ALTER TABLE people ADD COLUMN maybe TEXT NOT NULL DEFAULT '[]'");
}
// migration: organizer can hide the group grid from guests
if (!db.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'show_group'").get()) {
  db.exec('ALTER TABLE events ADD COLUMN show_group INTEGER NOT NULL DEFAULT 1');
}

// ---------- helpers ----------
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const newSecret = () => crypto.randomBytes(18).toString('base64url');
const ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
function newId(len = 10) {
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += ID_CHARS[bytes[i] % ID_CHARS.length];
  return s;
}
const nameKey = (n) => n.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const cleanName = (n) => String(n || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': typeof body === 'object' && !Buffer.isBuffer(body) ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > LIMITS.bodyBytes) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

// Simple in-memory rate limit for event creation.
const createLog = new Map();
function allowCreate(ip) {
  const now = Date.now();
  const list = (createLog.get(ip) || []).filter((t) => now - t < 3600_000);
  if (list.length >= LIMITS.createsPerHour) return false;
  list.push(now);
  createLog.set(ip, list);
  return true;
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';

// ---------- event model ----------
function loadEvent(id) {
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(String(id));
  if (!row) throw new HttpError(404, 'Event not found');
  return row;
}
function shape(ev) {
  const days = JSON.parse(ev.days);
  const slotsPerDay = (ev.end_min - ev.start_min) / ev.slot_min;
  return { days, slotsPerDay, total: days.length * slotsPerDay };
}
function publicEvent(ev) {
  const { days, slotsPerDay } = shape(ev);
  return {
    id: ev.id, title: ev.title, kind: ev.kind, days,
    start: ev.start_min, end: ev.end_min, slot: ev.slot_min, slotsPerDay,
    showGroup: !!ev.show_group,
  };
}
function isAdmin(req, ev) {
  const key = req.headers['x-admin-key'];
  return typeof key === 'string' && key.length > 0 && safeEqualHex(sha256(key), ev.admin_hash);
}
function personByToken(ev, token) {
  if (typeof token !== 'string' || !token) return null;
  return db.prepare('SELECT * FROM people WHERE event_id = ? AND token_hash = ?').get(ev.id, sha256(token)) || null;
}

function validateCreate(b) {
  const title = cleanName(b.title).slice(0, LIMITS.titleLen);
  if (!title) throw new HttpError(400, 'Give the event a name');
  const kind = b.kind === 'days' ? 'days' : 'dates';
  let days = Array.isArray(b.days) ? b.days : [];
  if (kind === 'dates') {
    days = [...new Set(days.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z'))))].sort();
  } else {
    days = [...new Set(days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  }
  if (!days.length) throw new HttpError(400, 'Pick at least one day');
  if (days.length > LIMITS.maxDays) throw new HttpError(400, `Pick at most ${LIMITS.maxDays} days`);
  const slot = [15, 30, 60].includes(Number(b.slot)) ? Number(b.slot) : 30;
  const start = Number(b.start), end = Number(b.end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 1440 || end <= start)
    throw new HttpError(400, 'The end time must be after the start time');
  if (start % slot || end % slot) throw new HttpError(400, 'Times must line up with the slot length');
  const showGroup = b.showGroup === false ? 0 : 1;
  return { title, kind, days, start, end, slot, showGroup };
}

// ---------- routes ----------
async function api(req, res, parts) {
  const method = req.method;

  // POST /api/events
  if (parts.length === 1 && method === 'POST') {
    if (!allowCreate(clientIp(req))) throw new HttpError(429, 'Too many events created; try again later');
    const v = validateCreate(await readJson(req));
    const id = newId(10);
    const adminKey = newSecret();
    db.prepare('INSERT INTO events (id, admin_hash, title, kind, days, start_min, end_min, slot_min, show_group, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, sha256(adminKey), v.title, v.kind, JSON.stringify(v.days), v.start, v.end, v.slot, v.showGroup, Date.now());
    return send(res, 201, { id, adminKey });
  }

  const ev = loadEvent(parts[1]);
  const sub = parts[2];

  // GET /api/events/:id  — event + group counts (+ names for admin)
  if (!sub && method === 'GET') {
    const { total } = shape(ev);
    const people = db.prepare('SELECT id, name, slots, maybe FROM people WHERE event_id = ? ORDER BY id').all(ev.id);
    const counts = new Array(total).fill(0);
    let responded = 0;
    const list = [];
    for (const p of people) {
      const s = JSON.parse(p.slots);
      const mb = JSON.parse(p.maybe);
      if (s.length || mb.length) responded++;
      // the group view lumps "maybe" in with "free"
      for (const i of new Set([...s, ...mb])) if (i >= 0 && i < total) counts[i]++;
      list.push({ id: p.id, name: p.name, slots: s, maybe: mb });
    }
    const admin = isAdmin(req, ev);
    // guests get no group data at all when the organizer has hidden it
    const out = { event: publicEvent(ev), counts: admin || ev.show_group ? counts : null, responded, joined: people.length, admin };
    if (admin) out.people = list;
    return send(res, 200, out);
  }

  // PATCH /api/events/:id  (admin) rename and/or show/hide group grid
  if (!sub && method === 'PATCH') {
    if (!isAdmin(req, ev)) throw new HttpError(403, 'Admin link required');
    const b = await readJson(req);
    let title = ev.title, show = ev.show_group;
    if (b.title !== undefined) {
      title = cleanName(b.title).slice(0, LIMITS.titleLen);
      if (!title) throw new HttpError(400, 'Title cannot be empty');
    }
    if (typeof b.showGroup === 'boolean') show = b.showGroup ? 1 : 0;
    db.prepare('UPDATE events SET title = ?, show_group = ? WHERE id = ?').run(title, show, ev.id);
    return send(res, 200, { ok: true, title, showGroup: !!show });
  }

  // DELETE /api/events/:id  (admin)
  if (!sub && method === 'DELETE') {
    if (!isAdmin(req, ev)) throw new HttpError(403, 'Admin link required');
    db.prepare('DELETE FROM events WHERE id = ?').run(ev.id);
    return send(res, 200, { ok: true });
  }

  // POST /api/events/:id/join  {name} or {token}
  if (sub === 'join' && method === 'POST') {
    const b = await readJson(req);
    // Returning with a token (same device, or "edit from another device" link)
    if (b.token) {
      const p = personByToken(ev, b.token);
      if (p) return send(res, 200, { name: p.name, slots: JSON.parse(p.slots), maybe: JSON.parse(p.maybe), token: b.token });
      if (!b.name) throw new HttpError(404, 'That edit link no longer works. The organizer may have removed it.');
    }
    const name = cleanName(b.name).slice(0, LIMITS.nameLen);
    if (!name) throw new HttpError(400, 'Enter your name');
    const key = nameKey(name);
    const existing = db.prepare('SELECT id FROM people WHERE event_id = ? AND name_key = ?').get(ev.id, key);
    if (existing) throw new HttpError(409, `"${name}" is already taken on another device. Use your "Edit on another device" link, pick a different name, or ask the organizer to reset it.`);
    const count = db.prepare('SELECT COUNT(*) AS n FROM people WHERE event_id = ?').get(ev.id).n;
    if (count >= LIMITS.maxPeople) throw new HttpError(400, 'This event is full');
    const token = newSecret();
    db.prepare('INSERT INTO people (event_id, name, name_key, token_hash, slots, updated_at) VALUES (?,?,?,?,?,?)')
      .run(ev.id, name, key, sha256(token), '[]', Date.now());
    return send(res, 201, { name, slots: [], maybe: [], token });
  }

  // PUT /api/events/:id/me  {token, slots}
  if (sub === 'me' && method === 'PUT') {
    const b = await readJson(req);
    const p = personByToken(ev, b.token);
    if (!p) throw new HttpError(403, 'Your answers were reset by the organizer. Reload to start again.');
    const { total } = shape(ev);
    if (!Array.isArray(b.slots) || (b.maybe != null && !Array.isArray(b.maybe))) throw new HttpError(400, 'Bad slots');
    const clean = (arr) => [...new Set(arr.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < total))].sort((a, c) => a - c);
    const slots = clean(b.slots);
    const free = new Set(slots);
    const maybe = clean(b.maybe || []).filter((i) => !free.has(i)); // a slot is free OR maybe, never both
    db.prepare('UPDATE people SET slots = ?, maybe = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(slots), JSON.stringify(maybe), Date.now(), p.id);
    return send(res, 200, { ok: true, count: slots.length, maybe: maybe.length });
  }

  // DELETE /api/events/:id/people/:pid  (admin) — removes answers and frees the name
  if (sub === 'people' && parts[3] && method === 'DELETE') {
    if (!isAdmin(req, ev)) throw new HttpError(403, 'Admin link required');
    db.prepare('DELETE FROM people WHERE event_id = ? AND id = ?').run(ev.id, Number(parts[3]));
    return send(res, 200, { ok: true });
  }

  throw new HttpError(404, 'Not found');
}

// ---------- static ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, pathname) {
  let file = pathname === '/' || pathname.startsWith('/e/') ? '/index.html' : pathname;
  const full = path.normalize(path.join(PUBLIC_DIR, file));
  if (!full.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');
  fs.readFile(full, (err, buf) => {
    if (err) return send(res, 404, 'Not found');
    const ext = path.extname(full);
    res.writeHead(200, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const pathname = url.pathname;
  try {
    if (pathname === '/healthz') return send(res, 200, 'ok');
    if (pathname.startsWith('/api/events')) {
      const parts = pathname.split('/').filter(Boolean).slice(1); // ['events', id?, sub?, pid?]
      return await api(req, res, parts);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    return serveStatic(req, res, pathname);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    return send(res, status, { error: status === 500 ? 'Something went wrong' : e.message });
  }
});

server.listen(PORT, () => console.log(`rufree listening on :${PORT}`));
