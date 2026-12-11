// Permuta do Batalhão — servidor Node + Express, persistência em JSON.
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');

app.use(express.json());
// Arquivos da tela (só estes três; nada mais da pasta é exposto)
for (const f of ['index.html', 'style.css', 'app.js']) {
  app.get('/' + f, (req, res) => res.sendFile(path.join(__dirname, f)));
}
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

// ---------- Persistência (JSON com escrita atômica) ----------
let db = { users: [], listings: [], proposals: [], sessions: {}, seeded: false };

function loadDb() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    db = Object.assign(db, JSON.parse(raw));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Erro ao ler data.json:', e.message);
  }
}

function saveDb() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE); // rename é atômico no mesmo sistema de arquivos
}

const uid = () => crypto.randomBytes(12).toString('hex');

// ---------- Senha com hash (scrypt) ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return salt + ':' + hash;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

// ---------- Sessão por cookie ----------
function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  header.split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function currentUser(req) {
  const token = parseCookies(req).sessao;
  if (!token) return null;
  const userId = db.sessions[token];
  if (!userId) return null;
  return db.users.find(u => u.id === userId) || null;
}

function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Você precisa entrar para continuar.' });
  req.user = user;
  next();
}

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[token] = userId;
  saveDb();
  res.setHeader('Set-Cookie',
    `sessao=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`);
}

const publicUser = u => ({ id: u.id, name: u.name, matricula: u.matricula });

// ---------- Anúncios de exemplo (primeira execução) ----------
function seedExamples() {
  if (db.seeded) return;
  db.seeded = true;
  const fmt = d => d.toISOString().slice(0, 10);
  const inDays = n => fmt(new Date(Date.now() + n * 86400000));
  const examples = [
    { ownerName: 'Sgt Almeida', category: 'disponivel', date: inDays(2), shift: 'noturno', price: 200, note: 'Posso tirar serviço noturno neste dia.' },
    { ownerName: 'Cb Barbosa', category: 'procurando', date: inDays(3), shift: 'diurno', price: 180, note: 'Preciso de cobertura no turno diurno.' },
    { ownerName: 'Sd Cardoso', category: 'disponivel', date: inDays(4), shift: '24h', price: 350, note: 'Disponível para 24h no fim de semana.' },
    { ownerName: 'Sgt Duarte', category: 'procurando', date: inDays(5), shift: 'noturno', price: 220, note: 'Troca ou pagamento, a combinar.' },
    { ownerName: 'Cb Esteves', category: 'disponivel', date: inDays(6), shift: 'diurno', price: 150, note: '' },
    { ownerName: 'Sd Ferreira', category: 'procurando', date: inDays(7), shift: '24h', price: 400, note: 'Urgente.' },
    { ownerName: 'Sgt Gomes', category: 'disponivel', date: inDays(8), shift: '06h às 18h', price: 170, note: 'Horário livre, prefiro de manhã.' },
    { ownerName: 'Cb Henrique', category: 'procurando', date: inDays(9), shift: 'diurno', price: 160, note: '' },
  ];
  for (const ex of examples) {
    db.listings.push({
      id: uid(), ownerId: 'exemplo', ownerName: ex.ownerName + ' (exemplo)',
      category: ex.category, date: ex.date, shift: ex.shift, price: ex.price,
      note: ex.note, status: 'aberto', closedById: null, closedByName: null,
      closedPrice: null, isExample: true, createdAt: new Date().toISOString(),
    });
  }
  saveDb();
}

loadDb();
// Exemplos desativados a pedido do José (2026-12-11): o app começa limpo.

// ---------- Autenticação ----------
app.post('/api/register', (req, res) => {
  const name = String(req.body.name || '').trim();
  const matricula = String(req.body.matricula || '').trim();
  const password = String(req.body.password || '');
  if (!name || !matricula || password.length < 4) {
    return res.status(400).json({ error: 'Preencha nome, matrícula e uma senha com pelo menos 4 caracteres.' });
  }
  if (db.users.some(u => u.matricula === matricula)) {
    return res.status(409).json({ error: 'Já existe cadastro com essa matrícula. Tente entrar.' });
  }
  const user = { id: uid(), name, matricula, passwordHash: hashPassword(password) };
  db.users.push(user);
  saveDb();
  startSession(res, user.id);
  res.status(201).json({ user: publicUser(user) });
});

app.post('/api/login', (req, res) => {
  const matricula = String(req.body.matricula || '').trim();
  const password = String(req.body.password || '');
  const user = db.users.find(u => u.matricula === matricula);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Matrícula ou senha incorretos.' });
  }
  startSession(res, user.id);
  res.json({ user: publicUser(user) });
});

app.post('/api/logout', (req, res) => {
  const token = parseCookies(req).sessao;
  if (token && db.sessions[token]) { delete db.sessions[token]; saveDb(); }
  res.setHeader('Set-Cookie', 'sessao=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const user = currentUser(req);
  res.json({ user: user ? publicUser(user) : null });
});

// ---------- Anúncios ----------
function listingView(listing, me) {
  const proposals = db.proposals
    .filter(p => p.listingId === listing.id)
    .filter(p => listing.ownerId === me.id || p.fromId === me.id)
    .map(p => ({
      id: p.id, fromId: p.fromId, fromName: p.fromName,
      price: p.price, status: p.status, createdAt: p.createdAt,
    }));
  return { ...listing, mine: listing.ownerId === me.id, proposals };
}

app.get('/api/listings', requireAuth, (req, res) => {
  const listings = db.listings
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
    .map(l => listingView(l, req.user));
  res.json({ listings, hasExamples: db.listings.some(l => l.isExample) });
});

app.post('/api/listings', requireAuth, (req, res) => {
  const category = req.body.category;
  const date = String(req.body.date || '').trim();
  const shift = String(req.body.shift || '').trim();
  const price = Number(req.body.price);
  const note = String(req.body.note || '').trim().slice(0, 280);
  if (!['disponivel', 'procurando'].includes(category)) {
    return res.status(400).json({ error: 'Escolha a categoria: Disponível ou Procurando.' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'Informe a data do serviço.' });
  }
  if (!shift) return res.status(400).json({ error: 'Informe o turno ou horário.' });
  if (!Number.isFinite(price) || price < 0) {
    return res.status(400).json({ error: 'Informe um preço válido em R$.' });
  }
  const listing = {
    id: uid(), ownerId: req.user.id, ownerName: req.user.name,
    category, date, shift, price, note, status: 'aberto',
    closedById: null, closedByName: null, closedPrice: null,
    isExample: false, createdAt: new Date().toISOString(),
  };
  db.listings.push(listing);
  saveDb();
  res.status(201).json({ listing: listingView(listing, req.user) });
});

function findListing(req, res) {
  const listing = db.listings.find(l => l.id === req.params.id);
  if (!listing) res.status(404).json({ error: 'Anúncio não encontrado.' });
  return listing;
}

function closeListing(listing, closedBy, price) {
  listing.status = 'fechado';
  listing.closedById = closedBy.id;
  listing.closedByName = closedBy.name;
  listing.closedPrice = price;
  for (const p of db.proposals) {
    if (p.listingId === listing.id && p.status === 'pendente') p.status = 'recusada';
  }
}

// Aceitar pelo preço do anúncio fecha a permuta
app.post('/api/listings/:id/accept', requireAuth, (req, res) => {
  const listing = findListing(req, res);
  if (!listing) return;
  if (listing.ownerId === req.user.id) {
    return res.status(400).json({ error: 'Você não pode aceitar o próprio anúncio.' });
  }
  if (listing.status !== 'aberto') {
    return res.status(409).json({ error: 'Este anúncio não está mais aberto.' });
  }
  closeListing(listing, req.user, listing.price);
  saveDb();
  res.json({ listing: listingView(listing, req.user) });
});

app.post('/api/listings/:id/cancel', requireAuth, (req, res) => {
  const listing = findListing(req, res);
  if (!listing) return;
  if (listing.ownerId !== req.user.id) {
    return res.status(403).json({ error: 'Só o dono pode cancelar o anúncio.' });
  }
  if (listing.status === 'fechado') {
    return res.status(409).json({ error: 'Permuta já fechada não pode ser cancelada.' });
  }
  listing.status = 'cancelado';
  saveDb();
  res.json({ listing: listingView(listing, req.user) });
});

app.post('/api/listings/:id/reopen', requireAuth, (req, res) => {
  const listing = findListing(req, res);
  if (!listing) return;
  if (listing.ownerId !== req.user.id) {
    return res.status(403).json({ error: 'Só o dono pode reabrir o anúncio.' });
  }
  if (listing.status !== 'cancelado') {
    return res.status(409).json({ error: 'Só anúncio cancelado pode ser reaberto.' });
  }
  listing.status = 'aberto';
  saveDb();
  res.json({ listing: listingView(listing, req.user) });
});

// Editar o próprio anúncio (data, turno, preço e observação)
app.put('/api/listings/:id', requireAuth, (req, res) => {
  const listing = findListing(req, res);
  if (!listing) return;
  if (listing.ownerId !== req.user.id) {
    return res.status(403).json({ error: 'Só o dono pode editar o anúncio.' });
  }
  if (listing.status === 'fechado') {
    return res.status(409).json({ error: 'Permuta já fechada não pode ser editada.' });
  }
  const date = String(req.body.date || '').trim();
  const shift = String(req.body.shift || '').trim();
  const price = Number(req.body.price);
  const note = String(req.body.note || '').trim().slice(0, 280);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'Informe a data do serviço.' });
  }
  if (!shift) return res.status(400).json({ error: 'Informe o turno ou horário.' });
  if (!Number.isFinite(price) || price < 0) {
    return res.status(400).json({ error: 'Informe um preço válido em R$.' });
  }
  listing.date = date;
  listing.shift = shift;
  listing.price = price;
  listing.note = note;
  saveDb();
  res.json({ listing: listingView(listing, req.user) });
});

// ---------- Negociação (contraproposta) ----------
app.post('/api/listings/:id/proposals', requireAuth, (req, res) => {
  const listing = findListing(req, res);
  if (!listing) return;
  if (listing.ownerId === req.user.id) {
    return res.status(400).json({ error: 'Você não pode negociar no próprio anúncio.' });
  }
  if (listing.status !== 'aberto') {
    return res.status(409).json({ error: 'Este anúncio não está mais aberto.' });
  }
  const price = Number(req.body.price);
  if (!Number.isFinite(price) || price < 0) {
    return res.status(400).json({ error: 'Informe um valor válido para a proposta.' });
  }
  const existing = db.proposals.find(p =>
    p.listingId === listing.id && p.fromId === req.user.id && p.status === 'pendente');
  if (existing) {
    existing.price = price;
    existing.createdAt = new Date().toISOString();
    saveDb();
    return res.json({ proposal: existing, updated: true });
  }
  const proposal = {
    id: uid(), listingId: listing.id, fromId: req.user.id,
    fromName: req.user.name, price, status: 'pendente',
    createdAt: new Date().toISOString(),
  };
  db.proposals.push(proposal);
  saveDb();
  res.status(201).json({ proposal });
});

app.post('/api/proposals/:id/accept', requireAuth, (req, res) => {
  const proposal = db.proposals.find(p => p.id === req.params.id);
  if (!proposal) return res.status(404).json({ error: 'Proposta não encontrada.' });
  const listing = db.listings.find(l => l.id === proposal.listingId);
  if (!listing || listing.ownerId !== req.user.id) {
    return res.status(403).json({ error: 'Só o dono do anúncio pode aceitar a proposta.' });
  }
  if (listing.status !== 'aberto' || proposal.status !== 'pendente') {
    return res.status(409).json({ error: 'Esta proposta não está mais pendente.' });
  }
  proposal.status = 'aceita';
  closeListing(listing, { id: proposal.fromId, name: proposal.fromName }, proposal.price);
  saveDb();
  res.json({ listing: listingView(listing, req.user) });
});

app.post('/api/proposals/:id/reject', requireAuth, (req, res) => {
  const proposal = db.proposals.find(p => p.id === req.params.id);
  if (!proposal) return res.status(404).json({ error: 'Proposta não encontrada.' });
  const listing = db.listings.find(l => l.id === proposal.listingId);
  if (!listing || listing.ownerId !== req.user.id) {
    return res.status(403).json({ error: 'Só o dono do anúncio pode recusar a proposta.' });
  }
  if (proposal.status !== 'pendente') {
    return res.status(409).json({ error: 'Esta proposta não está mais pendente.' });
  }
  proposal.status = 'recusada';
  saveDb();
  res.json({ ok: true });
});

// Remover anúncios de exemplo
app.post('/api/clear-examples', requireAuth, (req, res) => {
  const exampleIds = new Set(db.listings.filter(l => l.isExample).map(l => l.id));
  db.listings = db.listings.filter(l => !l.isExample);
  db.proposals = db.proposals.filter(p => !exampleIds.has(p.listingId));
  saveDb();
  res.json({ ok: true, removed: exampleIds.size });
});

app.listen(PORT, () => {
  console.log(`Permuta do Batalhão rodando em http://localhost:${PORT}`);
});
