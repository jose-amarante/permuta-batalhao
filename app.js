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
const typeLabel = t => (t === 'extraordinario' ? 'Extraordinário' : 'Ordinário');

// ---------- Telas ----------
function showAuth() {
  $('#auth-screen').classList.remove('hidden');
  $('#app-screen').classList.add('hidden');
  if (typeof stopNotifications === 'function') stopNotifications();
}

function updateWho() {
  $('#who').textContent = `${me.name} · matrícula ${me.matricula}`;
}

function showApp() {
  $('#auth-screen').classList.add('hidden');
  $('#app-screen').classList.remove('hidden');
  updateWho();
  startNotifications();
}

function showError(sel, msg) {
  const el = $(sel);
  el.textContent = msg || '';
  el.classList.toggle('hidden', !msg);
}

function showSuccess(sel, msg) {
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
    if (activeTab === 'perfil') fillProfile();
    render();
  });
});

$('#search').addEventListener('input', render);
$('#shift-filter').addEventListener('change', render);
$('#type-filter').addEventListener('change', render);

function visibleListings() {
  const q = $('#search').value.trim().toLowerCase();
  const shift = $('#shift-filter').value;
  const type = $('#type-filter').value;
  return listings.filter(l => {
    if (activeTab === 'fechados') {
      if (l.status !== 'fechado') return false;
    } else {
      if (l.category !== activeTab) return false;
      if (l.status === 'fechado') return false;
      if (l.status === 'cancelado') return false;
    }
    if (shift && l.shift !== shift) return false;
    if (type && (l.serviceType || 'ordinario') !== type) return false;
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
      <button class="btn-danger" data-action="delete" data-id="${l.id}" type="button">Excluir anúncio</button>
    </div>`;
  }

  const proposals = l.proposals.length
    ? `<div class="proposals"><h4>Propostas</h4>${l.proposals.map(p => proposalHtml(l, p)).join('')}</div>`
    : '';

  const avatar = l.ownerPhoto
    ? `<img class="avatar" src="${esc(l.ownerPhoto)}" alt="">`
    : `<span class="avatar avatar-initial">${esc((l.ownerName || '?').trim().charAt(0).toUpperCase())}</span>`;

  return `<article class="card ${l.mine ? 'mine' : ''}" data-card-id="${l.id}">
    <div class="card-head">
      <span class="name">${avatar}<span>${esc(l.ownerName)}${tags}</span></span>
      <span class="price">${money(l.price)}</span>
    </div>
    <p class="meta">${fmtDate(l.date)} · ${esc(shiftLabel(l.shift))} · ${typeLabel(l.serviceType)}</p>
    ${l.ownerContact ? `<p class="contact">Contato: ${esc(l.ownerContact)}</p>` : ''}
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

  const isProfile = activeTab === 'perfil';
  $('#profile-section').classList.toggle('hidden', !isProfile);
  for (const sel of ['#filters', '#actions', '#cards']) {
    $(sel).classList.toggle('hidden', isProfile);
  }
  if (isProfile) {
    $('#empty').classList.add('hidden');
    $('#clear-examples').classList.add('hidden');
    return;
  }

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
  if (!btn) {
    const card = e.target.closest('article[data-card-id]');
    if (card && !e.target.closest('input, a')) openDetail(card.dataset.cardId);
    return;
  }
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
    } else if (action === 'delete') {
      if (!confirm('Excluir seu anúncio? Ele some de vez.')) return;
      await api(`/api/listings/${id}`, { method: 'DELETE' });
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

// ---------- Detalhe do anúncio ----------
function whatsappLink(l) {
  const digits = String(l.ownerContact || '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  const number = digits.length <= 11 ? '55' + digits : digits;
  const category = l.category === 'disponivel'
    ? 'vi seu anúncio de disponibilidade' : 'vi seu anúncio procurando alguém';
  const text = `Olá, ${l.ownerName}! ${category} para o serviço ${typeLabel(l.serviceType).toLowerCase()} de ${fmtDate(l.date)} (${shiftLabel(l.shift)}) por ${money(l.price)} no app Permuta do Batalhão. Podemos conversar?`;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

function openDetail(id) {
  const l = listings.find(x => x.id === id);
  if (!l) return;
  const avatar = l.ownerPhoto
    ? `<img class="avatar" src="${esc(l.ownerPhoto)}" alt="">`
    : `<span class="avatar avatar-initial">${esc((l.ownerName || '?').trim().charAt(0).toUpperCase())}</span>`;
  const category = l.category === 'disponivel'
    ? 'Disponível para tirar serviço' : 'Procurando alguém para o serviço';

  let statusInfo = '';
  if (l.status === 'fechado') {
    statusInfo = `<p class="closed-info">Fechado com ${esc(l.closedByName)} por ${money(l.closedPrice)}</p>`;
  }

  let actions = '';
  if (l.status === 'aberto' && !l.mine) {
    const wa = whatsappLink(l);
    actions = `<div class="detail-actions">
      <button class="btn-accept" data-daction="accept" type="button">Aceitar por ${money(l.price)}</button>
      <button class="btn-negotiate" data-daction="negotiate-toggle" type="button">Negociar</button>
      <div class="negotiate-row hidden" id="detail-negotiate-row">
        <input type="number" min="0" step="1" inputmode="numeric" placeholder="Seu valor (R$)" id="detail-negotiate-input">
        <button data-daction="negotiate-send" type="button">Enviar proposta</button>
      </div>
      ${wa
        ? `<a class="btn-whatsapp" href="${wa}" target="_blank" rel="noopener">Entrar em contato (WhatsApp)</a>`
        : '<span class="btn-whatsapp disabled">Sem contato cadastrado</span>'}
    </div>`;
  } else if (l.mine && l.status === 'aberto') {
    actions = `<div class="detail-actions">
      <button class="btn-neutral" data-daction="edit" type="button">Editar anúncio</button>
      <button class="btn-danger" data-daction="delete" type="button">Excluir anúncio</button>
    </div>`;
  }

  const proposals = l.proposals.length
    ? `<div class="proposals"><h4>Propostas</h4>${l.proposals.map(p => proposalHtml(l, p)).join('')}</div>`
    : '';

  $('#detail-box').innerHTML = `
    <div class="detail-head">
      ${avatar}
      <div>
        <div class="detail-name">${esc(l.ownerName)}${l.mine ? '<span class="tag mine-tag">Meu anúncio</span>' : ''}</div>
        <div class="detail-category">${category}</div>
      </div>
    </div>
    <div class="detail-rows">
      <div class="row"><span class="label">Data do serviço</span><span class="value">${fmtDate(l.date)}</span></div>
      <div class="row"><span class="label">Turno</span><span class="value">${esc(shiftLabel(l.shift))}</span></div>
      <div class="row"><span class="label">Tipo de serviço</span><span class="value">${typeLabel(l.serviceType)}</span></div>
      <div class="row"><span class="label">Preço</span><span class="detail-price">${money(l.price)}</span></div>
      ${l.ownerContact ? `<div class="row"><span class="label">Contato</span><span class="value">${esc(l.ownerContact)}</span></div>` : ''}
      ${l.note ? `<div class="row"><span class="label">Observação</span><span class="value">${esc(l.note)}</span></div>` : ''}
    </div>
    ${statusInfo}
    ${proposals}
    ${actions}
    <div class="detail-actions">
      <button class="ghost" data-daction="close" type="button">Fechar</button>
    </div>`;
  $('#detail-box').dataset.listingId = id;
  $('#detail-modal').classList.remove('hidden');
}

function closeDetail() { $('#detail-modal').classList.add('hidden'); }

$('#detail-modal').addEventListener('click', async e => {
  if (e.target.id === 'detail-modal') { closeDetail(); return; }
  const btn = e.target.closest('button[data-daction], button[data-action]');
  if (!btn) return;
  const id = $('#detail-box').dataset.listingId;
  const daction = btn.dataset.daction;
  const action = btn.dataset.action;
  try {
    if (daction === 'close') { closeDetail(); return; }
    if (daction === 'negotiate-toggle') {
      document.getElementById('detail-negotiate-row').classList.toggle('hidden');
      document.getElementById('detail-negotiate-input').focus();
      return;
    }
    if (daction === 'edit') { closeDetail(); openEditModal(id); return; }
    if (daction === 'accept') {
      if (!confirm('Aceitar este anúncio e fechar a permuta pelo preço anunciado?')) return;
      await api(`/api/listings/${id}/accept`, { method: 'POST' });
    } else if (daction === 'negotiate-send') {
      const price = Number(document.getElementById('detail-negotiate-input').value);
      if (!Number.isFinite(price) || price < 0) { showError('#app-error', 'Informe um valor válido para a proposta.'); return; }
      await api(`/api/listings/${id}/proposals`, { method: 'POST', body: JSON.stringify({ price }) });
    } else if (daction === 'delete') {
      if (!confirm('Excluir seu anúncio? Ele some de vez.')) return;
      await api(`/api/listings/${id}`, { method: 'DELETE' });
      closeDetail();
      await loadListings();
      return;
    } else if (action === 'proposal-accept') {
      if (!confirm('Aceitar esta proposta e fechar a permuta?')) return;
      await api(`/api/proposals/${btn.dataset.id}/accept`, { method: 'POST' });
    } else if (action === 'proposal-reject') {
      await api(`/api/proposals/${btn.dataset.id}/reject`, { method: 'POST' });
    } else {
      return;
    }
    await loadListings();
    openDetail(id);
  } catch (err) { showError('#app-error', err.message); closeDetail(); }
});

// ---------- Notificações ----------
let notifications = [];
let lastUnread = 0;
let notificationsTimer = null;

async function loadNotifications() {
  try {
    const data = await api('/api/notifications');
    notifications = data.notifications;
    const badge = $('#bell-badge');
    badge.textContent = data.unread > 9 ? '9+' : String(data.unread);
    badge.classList.toggle('hidden', data.unread === 0);
    if (data.unread > lastUnread && lastUnread >= 0 && 'Notification' in window
        && Notification.permission === 'granted') {
      const newest = notifications.find(n => !n.read);
      if (newest) new Notification('Permuta do Batalhão', { body: newest.text });
    }
    lastUnread = data.unread;
  } catch { /* silencioso: tenta de novo no próximo ciclo */ }
}

function startNotifications() {
  loadNotifications();
  clearInterval(notificationsTimer);
  notificationsTimer = setInterval(loadNotifications, 30000);
}

function stopNotifications() {
  clearInterval(notificationsTimer);
  notificationsTimer = null;
  lastUnread = 0;
  $('#bell-badge').classList.add('hidden');
}

$('#bell-btn').addEventListener('click', async () => {
  await loadNotifications();
  const list = $('#notifications-list');
  list.innerHTML = notifications.length
    ? notifications.map(n => `<div class="notification ${n.read ? '' : 'unread'}">${esc(n.text)}<span class="when">${new Date(n.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span></div>`).join('')
    : '<p class="notifications-empty">Nenhuma notificação por aqui ainda.</p>';
  const enableBtn = $('#enable-browser-notifications');
  enableBtn.classList.toggle('hidden',
    !('Notification' in window) || Notification.permission !== 'default');
  $('#notifications-modal').classList.remove('hidden');
  if (notifications.some(n => !n.read)) {
    try { await api('/api/notifications/read', { method: 'POST' }); } catch { /* ok */ }
    lastUnread = 0;
    $('#bell-badge').classList.add('hidden');
  }
});

$('#notifications-close').addEventListener('click', () => {
  $('#notifications-modal').classList.add('hidden');
});
$('#notifications-modal').addEventListener('click', e => {
  if (e.target.id === 'notifications-modal') e.target.classList.add('hidden');
});
$('#enable-browser-notifications').addEventListener('click', async () => {
  if ('Notification' in window) await Notification.requestPermission();
  $('#enable-browser-notifications').classList.add('hidden');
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
  form.serviceType.value = l.serviceType || 'ordinario';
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
  const submitBtn = e.target.querySelector('button[type="submit"]');
  if (submitBtn.disabled) return;
  submitBtn.disabled = true;
  const originalText = submitBtn.textContent;
  submitBtn.textContent = 'Publicando…';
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
          serviceType: f.get('serviceType'),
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
          serviceType: f.get('serviceType'),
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
  finally { submitBtn.disabled = false; submitBtn.textContent = originalText; }
});

// ---------- Perfil ----------
let pendingPhoto; // undefined = não mexeu; null = remover; string = nova foto

function profileAvatarHtml(photo, name) {
  return photo
    ? `<img class="profile-avatar" src="${esc(photo)}" alt="">`
    : `<span class="profile-avatar avatar-initial">${esc((name || '?').trim().charAt(0).toUpperCase())}</span>`;
}

function fillProfile() {
  const form = $('#profile-form');
  form.name.value = me.name || '';
  form.contact.value = me.contact || '';
  pendingPhoto = undefined;
  $('#profile-avatar').innerHTML = profileAvatarHtml(me.photo, me.name);
  $('#photo-input').value = '';
  $('#password-form').reset();
  showError('#profile-error', ''); showSuccess('#profile-success', '');
  showError('#password-error', ''); showSuccess('#password-success', '');
}

$('#photo-input').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const scale = Math.min(1, 256 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    pendingPhoto = canvas.toDataURL('image/jpeg', 0.85);
    $('#profile-avatar').innerHTML = profileAvatarHtml(pendingPhoto, me.name);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    showError('#profile-error', 'Não foi possível ler essa imagem. Tente outra foto.');
  };
  img.src = url;
});

$('#photo-remove').addEventListener('click', () => {
  pendingPhoto = null;
  $('#photo-input').value = '';
  $('#profile-avatar').innerHTML = profileAvatarHtml(null, $('#profile-form').name.value);
});

$('#profile-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const body = { name: f.get('name'), contact: f.get('contact') };
  if (pendingPhoto !== undefined) body.photo = pendingPhoto;
  try {
    const data = await api('/api/profile', { method: 'PUT', body: JSON.stringify(body) });
    me = data.user;
    pendingPhoto = undefined;
    updateWho();
    showError('#profile-error', '');
    showSuccess('#profile-success', 'Perfil salvo.');
    await loadListings(); // atualiza foto/contato/nome nos cartões
  } catch (err) {
    showSuccess('#profile-success', '');
    showError('#profile-error', err.message);
  }
});

$('#password-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const newPassword = String(f.get('newPassword') || '');
  if (newPassword.length < 4) {
    showError('#password-error', 'A nova senha precisa ter pelo menos 4 caracteres.');
    return;
  }
  if (newPassword !== String(f.get('confirmPassword') || '')) {
    showError('#password-error', 'A confirmação não confere com a nova senha.');
    return;
  }
  try {
    await api('/api/profile/password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: f.get('currentPassword'),
        newPassword,
      }),
    });
    e.target.reset();
    showError('#password-error', '');
    showSuccess('#password-success', 'Senha trocada com sucesso.');
  } catch (err) {
    showSuccess('#password-success', '');
    showError('#password-error', err.message);
  }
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
