// Permuta do Batalhão — frontend
const $ = sel => document.querySelector(sel);

let me = null;
let listings = [];
let activeTab = 'disponivel';

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado. Tente de novo.');
  return data;
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const money = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 });

function fmtDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekday = dt.toLocaleDateString('pt-BR', { weekday: 'short' });
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y} (${weekday})`;
}

const shiftLabel = s => ({ diurno: 'Diurno', noturno: 'Noturno', '24h': '24h' }[s] || s);

// ---------- Telas ----------
function showAuth() {
  $('#auth-screen').classList.remove('hidden');
  $('#app-screen').classList.add('hidden');
}

function showApp() {
  $('#auth-screen').classList.add('hidden');
  $('#app-screen').classList.remove('hidden');
  $('#who').textContent = `${me.name} · matrícula ${me.matricula}`;
}

function showError(sel, msg) {
  const el = $(sel);
  el.textContent = msg || '';
  el.classList.toggle('hidden', !msg);
}

// ---------- Autenticação ----------
$('#tab-login').addEventListener('click', () => switchAuthTab('login'));
$('#tab-register').addEventListener('click', () => switchAuthTab('register'));

function switchAuthTab(which) {
  $('#tab-login').classList.toggle('active', which === 'login');
  $('#tab-register').classList.toggle('active', which === 'register');
  $('#login-form').classList.toggle('hidden', which !== 'login');
  $('#register-form').classList.toggle('hidden', which !== 'register');
  showError('#auth-error', '');
}

$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const data = await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ matricula: f.get('matricula'), password: f.get('password') }),
    });
    me = data.user;
    showApp();
    await loadListings();
  } catch (err) { showError('#auth-error', err.message); }
});

$('#register-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const data = await api('/api/register', {
      method: 'POST',
      body: JSON.stringify({
        name: f.get('name'), matricula: f.get('matricula'), password: f.get('password'),
      }),
    });
    me = data.user;
    showApp();
    await loadListings();
  } catch (err) { showError('#auth-error', err.message); }
});

$('#logout-btn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  me = null;
  listings = [];
  showAuth();
});

// ---------- Anúncios ----------
async function loadListings() {
  try {
    const data = await api('/api/listings');
    listings = data.listings;
    $('#clear-examples').classList.toggle('hidden', !data.hasExamples);
    showError('#app-error', '');
    render();
  } catch (err) { showError('#app-error', err.message); }
}

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    activeTab = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    render();
  });
});

$('#search').addEventListener('input', render);
$('#shift-filter').addEventListener('change', render);

function visibleListings() {
  const q = $('#search').value.trim().toLowerCase();
  const shift = $('#shift-filter').value;
  return listings.filter(l => {
    if (activeTab === 'fechados') {
      if (l.status !== 'fechado') return false;
    } else {
      if (l.category !== activeTab) return false;
      if (l.status === 'fechado') return false;
      // cancelado só aparece para o dono, para poder reabrir
      if (l.status === 'cancelado' && !l.mine) return false;
    }
    if (shift && l.shift !== shift) return false;
    if (q && !(l.ownerName.toLowerCase().includes(q) || (l.note || '').toLowerCase().includes(q))) return false;
    return true;
  });
}

function proposalHtml(l, p) {
  if (l.mine && p.status === 'pendente') {
    return `<div class="proposal">
      <span><strong>${esc(p.fromName)}</strong> propôs <strong>${money(p.price)}</strong></span>
      <span class="p-actions">
        <button class="btn-accept" data-action="proposal-accept" data-id="${p.id}" type="button">Aceitar</button>
        <button class="btn-danger" data-action="proposal-reject" data-id="${p.id}" type="button">Recusar</button>
      </span>
    </div>`;
  }
  const statusText = { pendente: 'aguardando resposta', aceita: 'aceita', recusada: 'recusada' }[p.status];
  const who = l.mine ? esc(p.fromName) : 'Sua proposta';
  return `<div class="proposal">
    <span>${who}: <strong>${money(p.price)}</strong></span>
    <span class="status">${statusText}</span>
  </div>`;
}

function cardHtml(l) {
  const tags = [
    l.isExample ? '<span class="tag">Exemplo</span>' : '',
    l.mine ? '<span class="tag mine-tag">Meu anúncio</span>' : '',
  ].join('');

  let statusInfo = '';
  if (l.status === 'fechado') {
    statusInfo = `<p class="closed-info">Fechado com ${esc(l.closedByName)} por ${money(l.closedPrice)}</p>`;
  } else if (l.status === 'cancelado') {
    statusInfo = '<p class="cancelled-info">Anúncio cancelado</p>';
  }

  let actions = '';
  if (l.status === 'aberto' && !l.mine) {
    actions = `<div class="card-actions">
      <button class="btn-accept" data-action="accept" data-id="${l.id}" type="button">Aceitar por ${money(l.price)}</button>
      <button class="btn-negotiate" data-action="negotiate-toggle" data-id="${l.id}" type="button">Negociar</button>
    </div>
    <div class="negotiate-row hidden" id="negotiate-${l.id}">
      <input type="number" min="0" step="1" inputmode="numeric" placeholder="Seu valor (R$)" id="negotiate-input-${l.id}">
      <button data-action="negotiate-send" data-id="${l.id}" type="button">Enviar proposta</button>
    </div>`;
  } else if (l.mine && l.status === 'aberto') {
    actions = `<div class="card-actions">
      <button class="btn-neutral" data-action="edit" data-id="${l.id}" type="button">Editar anúncio</button>
      <button class="btn-danger" data-action="cancel" data-id="${l.id}" type="button">Cancelar anúncio</button>
    </div>`;
  } else if (l.mine && l.status === 'cancelado') {
    actions = `<div class="card-actions">
      <button class="btn-neutral" data-action="edit" data-id="${l.id}" type="button">Editar anúncio</button>
      <button class="btn-neutral" data-action="reopen" data-id="${l.id}" type="button">Reabrir anúncio</button>
    </div>`;
  }

  const proposals = l.proposals.length
    ? `<div class="proposals"><h4>Propostas</h4>${l.proposals.map(p => proposalHtml(l, p)).join('')}</div>`
    : '';

  return `<article class="card ${l.mine ? 'mine' : ''}">
    <div class="card-head">
      <span class="name">${esc(l.ownerName)}${tags}</span>
      <span class="price">${money(l.price)}</span>
    </div>
    <p class="meta">${fmtDate(l.date)} · ${esc(shiftLabel(l.shift))}</p>
    ${l.note ? `<p class="note">${esc(l.note)}</p>` : ''}
    ${statusInfo}
    ${actions}
    ${proposals}
  </article>`;
}

function render() {
  const open = cat => listings.filter(l => l.category === cat && l.status === 'aberto').length;
  $('#count-disponivel').textContent = open('disponivel');
  $('#count-procurando').textContent = open('procurando');
  $('#count-fechados').textContent = listings.filter(l => l.status === 'fechado').length;

  const visible = visibleListings();
  $('#cards').innerHTML = visible.map(cardHtml).join('');
  const empty = $('#empty');
  if (!visible.length) {
    empty.textContent = activeTab === 'fechados'
      ? 'Nenhuma permuta fechada ainda.'
      : 'Nenhum anúncio aqui ainda. Publique o primeiro!';
    empty.classList.remove('hidden');
  } else {
    empty.classList.add('hidden');
  }
}

// Ações nos cartões (delegação de eventos)
$('#cards').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  try {
    if (action === 'negotiate-toggle') {
      document.getElementById('negotiate-' + id).classList.toggle('hidden');
      document.getElementById('negotiate-input-' + id).focus();
      return;
    }
    if (action === 'accept') {
      if (!confirm('Aceitar este anúncio e fechar a permuta pelo preço anunciado?')) return;
      await api(`/api/listings/${id}/accept`, { method: 'POST' });
    } else if (action === 'negotiate-send') {
      const price = Number(document.getElementById('negotiate-input-' + id).value);
      if (!Number.isFinite(price) || price < 0) { showError('#app-error', 'Informe um valor válido para a proposta.'); return; }
      await api(`/api/listings/${id}/proposals`, { method: 'POST', body: JSON.stringify({ price }) });
    } else if (action === 'edit') {
      openEditModal(id);
      return;
    } else if (action === 'cancel') {
      if (!confirm('Cancelar seu anúncio?')) return;
      await api(`/api/listings/${id}/cancel`, { method: 'POST' });
    } else if (action === 'reopen') {
      await api(`/api/listings/${id}/reopen`, { method: 'POST' });
    } else if (action === 'proposal-accept') {
      if (!confirm('Aceitar esta proposta e fechar a permuta?')) return;
      await api(`/api/proposals/${id}/accept`, { method: 'POST' });
    } else if (action === 'proposal-reject') {
      await api(`/api/proposals/${id}/reject`, { method: 'POST' });
    }
    await loadListings();
  } catch (err) { showError('#app-error', err.message); }
});

$('#clear-examples').addEventListener('click', async () => {
  if (!confirm('Remover todos os anúncios de exemplo?')) return;
  try {
    await api('/api/clear-examples', { method: 'POST' });
    await loadListings();
  } catch (err) { showError('#app-error', err.message); }
});

// ---------- Novo anúncio ----------
function openModal(category) {
  const form = $('#listing-form');
  form.reset();
  delete form.dataset.editingId;
  form.querySelector('button[type="submit"]').textContent = 'Publicar';
  form.category.value = category;
  form.date.value = new Date().toISOString().slice(0, 10);
  $('#modal-title').textContent = category === 'disponivel'
    ? 'Estou disponível para tirar serviço'
    : 'Estou procurando alguém para o serviço';
  $('#shift-custom-wrap').classList.add('hidden');
  showError('#modal-error', '');
  $('#modal').classList.remove('hidden');
}

function openEditModal(id) {
  const l = listings.find(x => x.id === id);
  if (!l) return;
  const form = $('#listing-form');
  form.reset();
  form.dataset.editingId = id;
  form.category.value = l.category;
  form.date.value = l.date;
  form.price.value = l.price;
  form.note.value = l.note || '';
  if (['diurno', 'noturno', '24h'].includes(l.shift)) {
    form.shift.value = l.shift;
    $('#shift-custom-wrap').classList.add('hidden');
  } else {
    form.shift.value = 'outro';
    form.shiftCustom.value = l.shift;
    $('#shift-custom-wrap').classList.remove('hidden');
  }
  $('#modal-title').textContent = 'Editar anúncio';
  form.querySelector('button[type="submit"]').textContent = 'Salvar alterações';
  showError('#modal-error', '');
  $('#modal').classList.remove('hidden');
}

function closeModal() { $('#modal').classList.add('hidden'); }

$('#new-disponivel').addEventListener('click', () => openModal('disponivel'));
$('#new-procurando').addEventListener('click', () => openModal('procurando'));
$('#modal-cancel').addEventListener('click', closeModal);
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
$('#shift-select').addEventListener('change', e => {
  $('#shift-custom-wrap').classList.toggle('hidden', e.target.value !== 'outro');
});

$('#listing-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const shift = f.get('shift') === 'outro'
    ? String(f.get('shiftCustom') || '').trim()
    : f.get('shift');
  const editingId = e.target.dataset.editingId;
  try {
    if (editingId) {
      await api(`/api/listings/${editingId}`, {
        method: 'PUT',
        body: JSON.stringify({
          date: f.get('date'),
          shift,
          price: Number(f.get('price')),
          note: f.get('note'),
        }),
      });
    } else {
      await api('/api/listings', {
        method: 'POST',
        body: JSON.stringify({
          category: f.get('category'),
          date: f.get('date'),
          shift,
          price: Number(f.get('price')),
          note: f.get('note'),
        }),
      });
    }
    closeModal();
    activeTab = f.get('category');
    document.querySelectorAll('.tab').forEach(t =>
      t.classList.toggle('active', t.dataset.tab === activeTab));
    await loadListings();
  } catch (err) { showError('#modal-error', err.message); }
});

// Mostrar/ocultar senha
document.querySelectorAll('.toggle-password').forEach(btn => {
  btn.addEventListener('click', () => {
    const input = btn.parentElement.querySelector('input');
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    btn.textContent = showing ? 'Mostrar' : 'Ocultar';
    btn.setAttribute('aria-label', showing ? 'Mostrar senha' : 'Ocultar senha');
    input.focus();
  });
});

// ---------- Início ----------
(async () => {
  try {
    const data = await api('/api/me');
    if (data.user) {
      me = data.user;
      showApp();
      await loadListings();
    } else {
      showAuth();
    }
  } catch {
    showAuth();
  }
})();
