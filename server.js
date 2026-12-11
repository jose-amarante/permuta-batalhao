// Permuta do Batalhão — servidor Node + Express, persistência em PostgreSQL.
// O banco fica fora do Render (ex.: Supabase), então contas, anúncios e
// sessões sobrevivem a atualizações e reinicializações do app.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;

const uid = () => crypto.randomBytes(12).toString('hex');

// ---------- Banco de dados ----------
function createPool() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error(
      'ERRO: a variável de ambiente DATABASE_URL não está definida.\n' +
      'O app precisa de um banco PostgreSQL (ex.: Supabase gratuito).\n' +
      'Defina DATABASE_URL com a connection string do banco e tente de novo.\n' +
      'Passo a passo no README.md.'
    );
    process.exit(1);
  }
  const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  return new Pool({
    connectionString: url,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 5,
  });
}

async function initDb(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id text PRIMARY KEY,
      name text NOT NULL,
      matricula text NOT NULL UNIQUE,
      password_hash text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS listings (
      id text PRIMARY KEY,
      owner_id text NOT NULL,
      owner_name text NOT NULL,
      category text NOT NULL,
      date text NOT NULL,
      shift text NOT NULL,
      price numeric NOT NULL,
      note text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'aberto',
      closed_by_id text,
      closed_by_name text,
      closed_price numeric,
      is_example boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS proposals (
      id text PRIMARY KEY,
      listing_id text NOT NULL,
      from_id text NOT NULL,
      from_name text NOT NULL,
      price numeric NOT NULL,
      status text NOT NULL DEFAULT 'pendente',
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token text PRIMARY KEY,
      user_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  // Perfil: foto e contato (migração idempotente para bancos já criados)
  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS photo text;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS contact text;
    ALTER TABLE listings ADD COLUMN IF NOT EXISTS service_type text NOT NULL DEFAULT 'ordinario';
    CREATE TABLE IF NOT EXISTS notifications (
      id text PRIMARY KEY,
      user_id text NOT NULL,
      type text NOT NULL,
      text text NOT NULL,
      listing_id text,
      is_read boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}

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

// ---------- Conversão de linhas do banco para o formato da API ----------
// numeric volta como string no driver pg e timestamptz como Date;
// a API sempre respondeu número e string ISO, então convertemos aqui.
const num = v => (v === null || v === undefined ? null : Number(v));
const iso = v => (v instanceof Date ? v.toISOString() : v);

function listingFromRow(r) {
  return {
    id: r.id, ownerId: r.owner_id, ownerName: r.owner_name,
    category: r.category, date: r.date, shift: r.shift,
    serviceType: r.service_type || 'ordinario',
    price: num(r.price), note: r.note, status: r.status,
    closedById: r.closed_by_id, closedByName: r.closed_by_name,
    closedPrice: num(r.closed_price), isExample: r.is_example,
    ownerPhoto: r.owner_photo ?? null, ownerContact: r.owner_contact ?? null,
    createdAt: iso(r.created_at),
  };
}

function proposalFromRow(r) {
  return {
    id: r.id, listingId: r.listing_id, fromId: r.from_id,
    fromName: r.from_name, price: num(r.price), status: r.status,
    createdAt: iso(r.created_at),
  };
}

const publicUser = u => ({
  id: u.id, name: u.name, matricula: u.matricula,
  contact: u.contact ?? null, photo: u.photo ?? null,
});

// ---------- App ----------
function createApp(pool) {
  const app = express();
  app.use(express.json({ limit: '1mb' })); // foto do perfil vai como data URL
  // Arquivos da tela (só estes três; nada mais da pasta é exposto)
  for (const f of ['index.html', 'style.css', 'app.js']) {
    app.get('/' + f, (req, res) => res.sendFile(path.join(__dirname, f)));
  }
  app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

  // Encaminha erros de rotas async para o tratador de erros abaixo.
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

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

  async function currentUser(req) {
    const token = parseCookies(req).sessao;
    if (!token) return null;
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.matricula, u.password_hash, u.contact, u.photo
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token = $1`,
      [token]
    );
    return rows[0] || null;
  }

  const requireAuth = wrap(async (req, res, next) => {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'Você precisa entrar para continuar.' });
    req.user = user;
    next();
  });

  async function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [token, userId]);
    res.setHeader('Set-Cookie',
      `sessao=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`);
  }

  // Exemplos desativados a pedido do José (2026-12-11): o app começa limpo.

  // ---------- Autenticação ----------
  app.post('/api/register', wrap(async (req, res) => {
    const name = String(req.body.name || '').trim();
    const matricula = String(req.body.matricula || '').trim();
    const password = String(req.body.password || '');
    if (!name || !matricula || password.length < 4) {
      return res.status(400).json({ error: 'Preencha nome, matrícula e uma senha com pelo menos 4 caracteres.' });
    }
    const existing = await pool.query('SELECT id FROM users WHERE matricula = $1', [matricula]);
    if (existing.rows.length) {
      return res.status(409).json({ error: 'Já existe cadastro com essa matrícula. Tente entrar.' });
    }
    const user = { id: uid(), name, matricula };
    try {
      await pool.query(
        'INSERT INTO users (id, name, matricula, password_hash) VALUES ($1, $2, $3, $4)',
        [user.id, name, matricula, hashPassword(password)]
      );
    } catch (e) {
      if (e.code === '23505') { // matrícula duplicada (corrida entre cadastros)
        return res.status(409).json({ error: 'Já existe cadastro com essa matrícula. Tente entrar.' });
      }
      throw e;
    }
    await startSession(res, user.id);
    res.status(201).json({ user: publicUser(user) });
  }));

  app.post('/api/login', wrap(async (req, res) => {
    const matricula = String(req.body.matricula || '').trim();
    const password = String(req.body.password || '');
    const { rows } = await pool.query('SELECT * FROM users WHERE matricula = $1', [matricula]);
    const user = rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Matrícula ou senha incorretos.' });
    }
    await startSession(res, user.id);
    res.json({ user: publicUser(user) });
  }));

  app.post('/api/logout', wrap(async (req, res) => {
    const token = parseCookies(req).sessao;
    if (token) await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
    res.setHeader('Set-Cookie', 'sessao=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
    res.json({ ok: true });
  }));

  app.get('/api/me', wrap(async (req, res) => {
    const user = await currentUser(req);
    res.json({ user: user ? publicUser(user) : null });
  }));

  // ---------- Perfil ----------
  app.put('/api/profile', requireAuth, wrap(async (req, res) => {
    const sets = [];
    const params = [req.user.id];
    const add = (column, value) => { params.push(value); sets.push(`${column} = $${params.length}`); };

    let newName = null;
    if ('name' in req.body) {
      newName = String(req.body.name || '').trim();
      if (newName.length < 2 || newName.length > 80) {
        return res.status(400).json({ error: 'O nome precisa ter entre 2 e 80 caracteres.' });
      }
      add('name', newName);
    }
    if ('contact' in req.body) {
      const contact = String(req.body.contact || '').trim();
      if (contact.length > 60) {
        return res.status(400).json({ error: 'O contato pode ter no máximo 60 caracteres.' });
      }
      add('contact', contact || null); // vazio limpa o contato
    }
    if ('photo' in req.body) {
      const photo = req.body.photo;
      if (photo === null || photo === '') {
        add('photo', null); // remover a foto
      } else if (typeof photo !== 'string' || !photo.startsWith('data:image/')) {
        return res.status(400).json({ error: 'A foto precisa ser uma imagem válida.' });
      } else if (photo.length > 300000) {
        return res.status(400).json({ error: 'A foto é grande demais. Escolha uma imagem menor.' });
      } else {
        add('photo', photo);
      }
    }
    if (!sets.length) {
      return res.json({ user: publicUser(req.user) });
    }
    const { rows } = await pool.query(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params
    );
    if (newName) { // mantém o nome nos anúncios já publicados
      await pool.query('UPDATE listings SET owner_name = $2 WHERE owner_id = $1',
        [req.user.id, newName]);
    }
    res.json({ user: publicUser(rows[0]) });
  }));

  app.post('/api/profile/password', requireAuth, wrap(async (req, res) => {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 4 caracteres.' });
    }
    if (!verifyPassword(currentPassword, req.user.password_hash)) {
      return res.status(401).json({ error: 'A senha atual está incorreta.' });
    }
    await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1',
      [req.user.id, hashPassword(newPassword)]);
    res.json({ ok: true });
  }));

  // ---------- Anúncios ----------
  // Propostas visíveis para mim: as dos meus anúncios e as que eu fiz.
  async function visibleProposals(me, listingId) {
    const params = [me.id];
    let where = `(p.from_id = $1 OR l.owner_id = $1)`;
    if (listingId) { params.push(listingId); where += ` AND p.listing_id = $2`; }
    const { rows } = await pool.query(
      `SELECT p.* FROM proposals p JOIN listings l ON l.id = p.listing_id
        WHERE ${where} ORDER BY p.created_at`,
      params
    );
    return rows.map(proposalFromRow);
  }

  async function listingView(listing, me) {
    const proposals = (await visibleProposals(me, listing.id)).map(p => ({
      id: p.id, fromId: p.fromId, fromName: p.fromName,
      price: p.price, status: p.status, createdAt: p.createdAt,
    }));
    const { rows } = await pool.query(
      'SELECT photo, contact FROM users WHERE id = $1', [listing.ownerId]
    );
    const owner = rows[0] || {};
    return {
      ...listing,
      ownerPhoto: owner.photo ?? null, ownerContact: owner.contact ?? null,
      mine: listing.ownerId === me.id, proposals,
    };
  }

  async function notify(userId, type, text, listingId) {
    if (!userId) return;
    await pool.query(
      'INSERT INTO notifications (id, user_id, type, text, listing_id) VALUES ($1, $2, $3, $4, $5)',
      [uid(), userId, type, text, listingId || null]
    );
  }

  const fmtDateBR = iso => {
    const [y, m, d] = String(iso).split('-');
    return `${d}/${m}/${y}`;
  };
  const moneyBR = v => 'R$ ' + Number(v).toLocaleString('pt-BR');

  // Anúncio aberto com a data passada some automaticamente
  async function deleteExpiredListings() {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    await pool.query(
      `DELETE FROM proposals WHERE listing_id IN
         (SELECT id FROM listings WHERE status = 'aberto' AND date < $1)`, [today]);
    await pool.query(
      `DELETE FROM listings WHERE status = 'aberto' AND date < $1`, [today]);
  }

  app.get('/api/listings', requireAuth, wrap(async (req, res) => {
    await deleteExpiredListings();
    const { rows } = await pool.query(
      `SELECT l.*, u.photo AS owner_photo, u.contact AS owner_contact
         FROM listings l LEFT JOIN users u ON u.id = l.owner_id
        WHERE l.status <> 'fechado' OR l.owner_id = $1 OR l.closed_by_id = $1
        ORDER BY l.date, l.created_at`,
      [req.user.id]
    );
    const proposals = await visibleProposals(req.user);
    const byListing = new Map();
    for (const p of proposals) {
      if (!byListing.has(p.listingId)) byListing.set(p.listingId, []);
      byListing.get(p.listingId).push({
        id: p.id, fromId: p.fromId, fromName: p.fromName,
        price: p.price, status: p.status, createdAt: p.createdAt,
      });
    }
    const listings = rows.map(r => {
      const listing = listingFromRow(r);
      return {
        ...listing,
        mine: listing.ownerId === req.user.id,
        proposals: byListing.get(listing.id) || [],
      };
    });
    const ex = await pool.query('SELECT EXISTS (SELECT 1 FROM listings WHERE is_example) AS has');
    res.json({ listings, hasExamples: ex.rows[0].has });
  }));

  app.post('/api/listings', requireAuth, wrap(async (req, res) => {
    const category = req.body.category;
    const date = String(req.body.date || '').trim();
    const shift = String(req.body.shift || '').trim();
    const price = Number(req.body.price);
    const note = String(req.body.note || '').trim().slice(0, 280);
    const serviceType = String(req.body.serviceType || 'ordinario').trim();
    if (!['ordinario', 'extraordinario'].includes(serviceType)) {
      return res.status(400).json({ error: 'Escolha o tipo de serviço: ordinário ou extraordinário.' });
    }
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
    // Toque duplo / reenvio: anúncio idêntico e aberto criado há pouco é o mesmo
    const dup = await pool.query(
      `SELECT * FROM listings
        WHERE owner_id = $1 AND category = $2 AND date = $3 AND shift = $4
          AND price = $5 AND note = $6 AND service_type = $7 AND status = 'aberto'
          AND created_at > now() - interval '5 minutes'
        ORDER BY created_at DESC LIMIT 1`,
      [req.user.id, category, date, shift, price, note, serviceType]
    );
    if (dup.rows[0]) {
      return res.status(200).json({
        listing: await listingView(listingFromRow(dup.rows[0]), req.user), duplicate: true,
      });
    }
    const { rows } = await pool.query(
      `INSERT INTO listings (id, owner_id, owner_name, category, date, shift, price, note, service_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [uid(), req.user.id, req.user.name, category, date, shift, price, note, serviceType]
    );
    const created = listingFromRow(rows[0]);
    const catLabel = category === 'disponivel' ? 'está disponível' : 'está procurando alguém';
    const typeLabel = serviceType === 'extraordinario' ? 'extraordinário' : 'ordinário';
    const others = await pool.query('SELECT id FROM users WHERE id <> $1', [req.user.id]);
    for (const u of others.rows) {
      await notify(u.id, 'novo-anuncio',
        `Nova solicitação: ${req.user.name} ${catLabel} para o serviço ${typeLabel} de ${fmtDateBR(date)} por ${moneyBR(price)}.`,
        created.id);
    }
    res.status(201).json({ listing: await listingView(created, req.user) });
  }));

  async function findListing(req, res) {
    const { rows } = await pool.query('SELECT * FROM listings WHERE id = $1', [req.params.id]);
    if (!rows[0]) {
      res.status(404).json({ error: 'Anúncio não encontrado.' });
      return null;
    }
    return listingFromRow(rows[0]);
  }

  async function closeListing(listing, closedBy, price) {
    const { rows } = await pool.query(
      `UPDATE listings
          SET status = 'fechado', closed_by_id = $2, closed_by_name = $3, closed_price = $4
        WHERE id = $1 RETURNING *`,
      [listing.id, closedBy.id, closedBy.name, price]
    );
    await pool.query(
      `UPDATE proposals SET status = 'recusada'
        WHERE listing_id = $1 AND status = 'pendente'`,
      [listing.id]
    );
    return listingFromRow(rows[0]);
  }

  // Aceitar pelo preço do anúncio fecha a permuta
  app.post('/api/listings/:id/accept', requireAuth, wrap(async (req, res) => {
    const listing = await findListing(req, res);
    if (!listing) return;
    if (listing.ownerId === req.user.id) {
      return res.status(400).json({ error: 'Você não pode aceitar o próprio anúncio.' });
    }
    if (listing.status !== 'aberto') {
      return res.status(409).json({ error: 'Este anúncio não está mais aberto.' });
    }
    const closed = await closeListing(listing, req.user, listing.price);
    await notify(listing.ownerId, 'aceita',
      `${req.user.name} aceitou seu anúncio do serviço de ${fmtDateBR(listing.date)} por ${moneyBR(listing.price)}. Permuta fechada!`,
      listing.id);
    res.json({ listing: await listingView(closed, req.user) });
  }));

  // Excluir o próprio anúncio (some de vez, com as propostas)
  app.delete('/api/listings/:id', requireAuth, wrap(async (req, res) => {
    const listing = await findListing(req, res);
    if (!listing) return;
    if (listing.ownerId !== req.user.id) {
      return res.status(403).json({ error: 'Só o dono pode excluir o anúncio.' });
    }
    if (listing.status === 'fechado') {
      return res.status(409).json({ error: 'Permuta já fechada não pode ser excluída.' });
    }
    await pool.query('DELETE FROM proposals WHERE listing_id = $1', [listing.id]);
    await pool.query('DELETE FROM listings WHERE id = $1', [listing.id]);
    res.json({ ok: true });
  }));

  // Editar o próprio anúncio (data, turno, preço e observação)
  app.put('/api/listings/:id', requireAuth, wrap(async (req, res) => {
    const listing = await findListing(req, res);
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
    const serviceType = String(req.body.serviceType || listing.serviceType || 'ordinario').trim();
    if (!['ordinario', 'extraordinario'].includes(serviceType)) {
      return res.status(400).json({ error: 'Escolha o tipo de serviço: ordinário ou extraordinário.' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'Informe a data do serviço.' });
    }
    if (!shift) return res.status(400).json({ error: 'Informe o turno ou horário.' });
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ error: 'Informe um preço válido em R$.' });
    }
    const { rows } = await pool.query(
      `UPDATE listings SET date = $2, shift = $3, price = $4, note = $5, service_type = $6
        WHERE id = $1 RETURNING *`,
      [listing.id, date, shift, price, note, serviceType]
    );
    res.json({ listing: await listingView(listingFromRow(rows[0]), req.user) });
  }));

  // ---------- Negociação (contraproposta) ----------
  app.post('/api/listings/:id/proposals', requireAuth, wrap(async (req, res) => {
    const listing = await findListing(req, res);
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
    const existing = await pool.query(
      `SELECT * FROM proposals
        WHERE listing_id = $1 AND from_id = $2 AND status = 'pendente'`,
      [listing.id, req.user.id]
    );
    if (existing.rows[0]) {
      const { rows } = await pool.query(
        'UPDATE proposals SET price = $2, created_at = now() WHERE id = $1 RETURNING *',
        [existing.rows[0].id, price]
      );
      await notify(listing.ownerId, 'proposta',
        `${req.user.name} atualizou a proposta para ${moneyBR(price)} no seu anúncio de ${fmtDateBR(listing.date)}.`,
        listing.id);
      return res.json({ proposal: proposalFromRow(rows[0]), updated: true });
    }
    const { rows } = await pool.query(
      `INSERT INTO proposals (id, listing_id, from_id, from_name, price)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [uid(), listing.id, req.user.id, req.user.name, price]
    );
    await notify(listing.ownerId, 'proposta',
      `Nova solicitação: ${req.user.name} propôs ${moneyBR(price)} no seu anúncio de ${fmtDateBR(listing.date)}.`,
      listing.id);
    res.status(201).json({ proposal: proposalFromRow(rows[0]) });
  }));

  async function findProposal(id) {
    const { rows } = await pool.query('SELECT * FROM proposals WHERE id = $1', [id]);
    return rows[0] ? proposalFromRow(rows[0]) : null;
  }

  async function findListingById(id) {
    const { rows } = await pool.query('SELECT * FROM listings WHERE id = $1', [id]);
    return rows[0] ? listingFromRow(rows[0]) : null;
  }

  app.post('/api/proposals/:id/accept', requireAuth, wrap(async (req, res) => {
    const proposal = await findProposal(req.params.id);
    if (!proposal) return res.status(404).json({ error: 'Proposta não encontrada.' });
    const listing = await findListingById(proposal.listingId);
    if (!listing || listing.ownerId !== req.user.id) {
      return res.status(403).json({ error: 'Só o dono do anúncio pode aceitar a proposta.' });
    }
    if (listing.status !== 'aberto' || proposal.status !== 'pendente') {
      return res.status(409).json({ error: 'Esta proposta não está mais pendente.' });
    }
    await pool.query(`UPDATE proposals SET status = 'aceita' WHERE id = $1`, [proposal.id]);
    const closed = await closeListing(
      listing, { id: proposal.fromId, name: proposal.fromName }, proposal.price
    );
    await notify(proposal.fromId, 'aceita',
      `${req.user.name} aceitou sua proposta de ${moneyBR(proposal.price)} para o serviço de ${fmtDateBR(listing.date)}. Permuta fechada!`,
      listing.id);
    res.json({ listing: await listingView(closed, req.user) });
  }));

  app.post('/api/proposals/:id/reject', requireAuth, wrap(async (req, res) => {
    const proposal = await findProposal(req.params.id);
    if (!proposal) return res.status(404).json({ error: 'Proposta não encontrada.' });
    const listing = await findListingById(proposal.listingId);
    if (!listing || listing.ownerId !== req.user.id) {
      return res.status(403).json({ error: 'Só o dono do anúncio pode recusar a proposta.' });
    }
    if (proposal.status !== 'pendente') {
      return res.status(409).json({ error: 'Esta proposta não está mais pendente.' });
    }
    await pool.query(`UPDATE proposals SET status = 'recusada' WHERE id = $1`, [proposal.id]);
    await notify(proposal.fromId, 'recusada',
      `${req.user.name} recusou sua proposta de ${moneyBR(proposal.price)} para o serviço de ${fmtDateBR(listing.date)}.`,
      listing.id);
    res.json({ ok: true });
  }));

  app.get('/api/notifications', requireAuth, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM notifications WHERE user_id = $1
        ORDER BY created_at DESC LIMIT 50`, [req.user.id]);
    res.json({
      notifications: rows.map(n => ({
        id: n.id, type: n.type, text: n.text, listingId: n.listing_id,
        read: n.is_read, createdAt: iso(n.created_at),
      })),
      unread: rows.filter(n => !n.is_read).length,
    });
  }));

  app.post('/api/notifications/read', requireAuth, wrap(async (req, res) => {
    await pool.query(
      'UPDATE notifications SET is_read = true WHERE user_id = $1 AND NOT is_read',
      [req.user.id]);
    res.json({ ok: true });
  }));

  // Remover anúncios de exemplo
  app.post('/api/clear-examples', requireAuth, wrap(async (req, res) => {
    await pool.query(
      `DELETE FROM proposals
        WHERE listing_id IN (SELECT id FROM listings WHERE is_example)`
    );
    const { rowCount } = await pool.query('DELETE FROM listings WHERE is_example');
    res.json({ ok: true, removed: rowCount });
  }));

  // Erros inesperados (ex.: banco fora do ar)
  app.use((err, req, res, next) => {
    console.error('Erro interno:', err);
    res.status(500).json({ error: 'Erro interno do servidor. Tente de novo.' });
  });

  return app;
}

// ---------- Inicialização ----------
if (require.main === module) {
  const pool = createPool();
  initDb(pool)
    .then(() => {
      createApp(pool).listen(PORT, () => {
        console.log(`Permuta do Batalhão rodando em http://localhost:${PORT}`);
      });
    })
    .catch(err => {
      console.error('ERRO: não foi possível conectar no banco de dados (DATABASE_URL).');
      console.error(err.message);
      process.exit(1);
    });
}

module.exports = { createApp, createPool, initDb };
