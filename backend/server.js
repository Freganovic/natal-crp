const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

let store = fs.existsSync(DB_FILE)
  ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
  : { wishes: {}, photos: {}, files: {} };
store.files = store.files || {};

function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store));
  fs.renameSync(tmp, DB_FILE);
}

const COLLECTIONS = ['wishes', 'photos'];

function isAdmin(req) {
  const key = process.env.ADMIN_KEY;
  return !!key && req.get('x-admin-key') === key;
}

// CORS: izinkan halaman dari Vercel mengakses API ini
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, x-admin-key');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '100kb' }));

app.get('/health', (req, res) => res.json({ ok: true }));

app.get('/api/admin/check', (req, res) => res.json({ ok: isAdmin(req) }));

// ---- Upload foto (harus didaftarkan SEBELUM route /api/:col) ----
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 32 * 1024 * 1024 } });

app.post('/api/upload', (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: err.message });
    }
    if (!req.file || !req.file.mimetype.startsWith('image/')) {
      return res.status(400).json({ error: 'image required' });
    }
    const id = crypto.randomBytes(12).toString('hex');
    const ext = (path.extname(req.file.originalname) || '.jpg').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.jpg';
    const filename = id + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), req.file.buffer);
    store.files[id] = filename;
    save();
    res.json({ id });
  });
});

app.get('/blob/:id', (req, res) => {
  const filename = store.files[req.params.id];
  if (!filename) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(path.join(UPLOAD_DIR, filename));
});

// ---- Data harapan dan foto ----
app.get('/api/:col', (req, res) => {
  const col = req.params.col;
  if (!COLLECTIONS.includes(col)) return res.status(404).json({ error: 'unknown collection' });
  const limit = Math.min(parseInt(req.query.limit, 10) || 500, 1000);
  const docs = Object.values(store[col])
    .sort((a, b) => (a.at || 0) - (b.at || 0))
    .slice(-limit);
  res.json({ docs });
});

app.post('/api/:col', (req, res) => {
  const col = req.params.col;
  if (!COLLECTIONS.includes(col)) return res.status(404).json({ error: 'unknown collection' });
  const body = req.body || {};
  if (typeof body.id !== 'string' || !body.id) return res.status(400).json({ error: 'id required' });

  let doc;
  if (col === 'wishes') {
    const name = String(body.name || '').trim().slice(0, 30);
    const text = String(body.text || '').trim().slice(0, 140);
    if (!name || !text) return res.status(400).json({ error: 'name and text required' });
    doc = { id: body.id, name, text, at: Number(body.at) || Date.now() };
  } else {
    if (typeof body.assetId !== 'string') return res.status(400).json({ error: 'assetId required' });
    const kind = body.kind === 'game' ? 'game' : 'real';
    doc = { id: body.id, assetId: body.assetId, kind, at: Number(body.at) || Date.now() };
  }
  store[col][body.id] = doc;
  save();
  res.json({ ok: true });
});

app.delete('/api/:col/:id', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'forbidden' });
  const col = req.params.col;
  if (!COLLECTIONS.includes(col)) return res.status(404).json({ error: 'unknown collection' });
  if (!store[col][req.params.id]) return res.status(404).json({ error: 'not found' });
  delete store[col][req.params.id];
  save();
  res.json({ ok: true });
});

app.listen(process.env.PORT || 3000, () => {
  console.log('API berjalan, data di', DATA_DIR);
});
