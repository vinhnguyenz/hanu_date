'use strict';

/* HanU Dating — frontend SPA (vanilla JS, không cần build).
   Mọi nội dung do người dùng nhập đều được escape trước khi đưa vào HTML. */

const $ = (sel) => document.querySelector(sel);

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  let data = {};
  try { data = await res.json(); } catch { /* phản hồi không phải JSON */ }
  if (!res.ok) throw new Error(data.error || 'Đã có lỗi xảy ra. Vui lòng thử lại.');
  return data;
}

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { el.hidden = true; }, 3400);
}

const state = {
  me: null,
  meta: { faculties: [], reportReasons: [] },
  deck: [],
  deckIndex: 0,
  matches: [],
  activeMatchId: null,
  activeProfile: null,
  lastMessageId: 0,
  pollTimer: null,
  reportTargetId: null,
  pendingEmail: '',
};

const GENDER_LABEL = { female: 'Nữ', male: 'Nam', other: 'Khác' };

function avatarStyle(profile) {
  if (profile.photoUrl) return `background-image:url('${esc(profile.photoUrl)}')`;
  const hue = (profile.id * 47) % 360;
  return `background:linear-gradient(135deg,hsl(${hue},75%,55%),hsl(${(hue + 60) % 360},75%,45%))`;
}
function initials(profile) {
  if (profile.photoUrl) return '';
  return esc((profile.displayName || '?').trim().charAt(0).toUpperCase());
}

/* ---------- Modal ---------- */
document.addEventListener('click', (e) => {
  const openBtn = e.target.closest('[data-open-modal]');
  if (openBtn) document.getElementById(openBtn.dataset.openModal).hidden = false;
  if (e.target.closest('[data-close-modal]')) e.target.closest('.modal').hidden = true;
  if (e.target.classList.contains('modal')) e.target.hidden = true;
});

/* ---------- Đăng nhập OTP ---------- */
async function requestOtp() {
  const email = $('#emailInput').value.trim().toLowerCase();
  const ageConfirmed = $('#ageCheckbox').checked;
  $('#loginError').textContent = '';
  $('#loginInfo').textContent = '';
  const btn = $('#requestOtpBtn');
  btn.disabled = true;
  try {
    const data = await api('/api/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email, ageConfirmed }),
    });
    state.pendingEmail = email;
    $('#otpEmailLabel').textContent = email;
    $('#otpStepEmail').hidden = true;
    $('#otpStepCode').hidden = false;
    $('#loginInfo').textContent = data.message;
    $('#codeInput').focus();
  } catch (err) {
    $('#loginError').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

async function verifyOtp() {
  const code = $('#codeInput').value.trim();
  $('#loginError').textContent = '';
  const btn = $('#verifyOtpBtn');
  btn.disabled = true;
  try {
    const data = await api('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email: state.pendingEmail, code }),
    });
    state.me = data.user;
    enterApp();
  } catch (err) {
    $('#loginError').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

$('#requestOtpBtn').addEventListener('click', requestOtp);
$('#verifyOtpBtn').addEventListener('click', verifyOtp);
$('#codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') verifyOtp(); });
$('#emailInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') requestOtp(); });
$('#backToEmailBtn').addEventListener('click', () => {
  $('#otpStepCode').hidden = true;
  $('#otpStepEmail').hidden = false;
  $('#loginInfo').textContent = '';
});
$('#resendOtpBtn').addEventListener('click', async () => {
  try {
    const data = await api('/api/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email: state.pendingEmail, ageConfirmed: true }),
    });
    $('#loginInfo').textContent = data.message;
  } catch (err) {
    $('#loginError').textContent = err.message;
  }
});

/* ---------- Vào ứng dụng ---------- */
function showView(viewId) {
  for (const id of ['discoverView', 'matchesView', 'profileView']) {
    document.getElementById(id).hidden = id !== viewId;
  }
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewId);
  });
  if (viewId !== 'matchesView') stopPolling();
  if (viewId === 'discoverView') loadDeck();
  if (viewId === 'matchesView') loadMatches();
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => showView(btn.dataset.view));
});

function enterApp() {
  $('#landingView').hidden = true;
  $('#appView').hidden = false;
  fillProfileForm();
  if (!state.me.profileComplete) {
    $('#profileHeading').textContent = 'Tạo hồ sơ hẹn hò của bạn';
    toast('Chào mừng đến HanU Dating! Hãy tạo hồ sơ để bắt đầu.');
    showView('profileView');
  } else {
    showView('discoverView');
  }
  refreshUnreadBadge();
}

/* ---------- Khám phá / quẹt thẻ ---------- */
async function loadDeck() {
  const faculty = $('#filterFaculty').value;
  const cohort = $('#filterCohort').value;
  const params = new URLSearchParams();
  if (faculty) params.set('faculty', faculty);
  if (cohort) params.set('cohort', cohort);
  $('#deckArea').innerHTML = '<div class="empty-state"><p>Đang tải hồ sơ…</p></div>';
  $('#deckActions').hidden = true;
  $('#cardSafety').hidden = true;
  try {
    const data = await api(`/api/discover?${params.toString()}`);
    state.deck = data.profiles;
    state.deckIndex = 0;
    renderCard();
  } catch (err) {
    $('#deckArea').innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
  }
}

function currentCard() {
  return state.deck[state.deckIndex] || null;
}

function renderCard() {
  const profile = currentCard();
  const area = $('#deckArea');
  if (!profile) {
    area.innerHTML = `
      <div class="empty-state">
        <div style="font-size:2.6rem">🌸</div>
        <h3>Hết hồ sơ để xem rồi</h3>
        <p class="muted">Chưa có thêm sinh viên HanU nào phù hợp với bộ lọc của bạn.
        Hãy quay lại sau, hoặc nới lỏng bộ lọc khoa/khóa nhé.</p>
      </div>`;
    $('#deckActions').hidden = true;
    $('#cardSafety').hidden = true;
    return;
  }
  const chips = profile.interests.map((i) => `<span class="chip">${esc(i)}</span>`).join('');
  area.innerHTML = `
    <article class="profile-card" id="profileCard">
      <div class="profile-photo" style="${avatarStyle(profile)}">${initials(profile)}</div>
      <div class="profile-body">
        <p class="profile-name">${esc(profile.displayName)}, ${esc(profile.age)}</p>
        <p class="profile-sub">${esc(profile.faculty)} · Khóa ${esc(profile.cohort)} · ${esc(GENDER_LABEL[profile.gender] || '')}</p>
        ${profile.bio ? `<p>${esc(profile.bio)}</p>` : ''}
        ${chips ? `<div class="chips">${chips}</div>` : ''}
      </div>
    </article>`;
  $('#deckActions').hidden = false;
  $('#cardSafety').hidden = false;
}

async function swipe(action) {
  const profile = currentCard();
  if (!profile) return;
  const card = $('#profileCard');
  if (card) card.classList.add(action === 'pass' ? 'swipe-pass' : 'swipe-like');
  try {
    const data = await api('/api/swipe', {
      method: 'POST',
      body: JSON.stringify({ targetId: profile.id, action }),
    });
    if (data.matched) {
      $('#matchModalText').textContent =
        `Bạn và ${profile.displayName} đã thích nhau. Bắt đầu trò chuyện thôi!`;
      $('#matchModal').hidden = false;
      $('#matchChatBtn').onclick = () => {
        $('#matchModal').hidden = true;
        showView('matchesView');
        setTimeout(() => openChat(data.matchId), 350);
      };
      refreshUnreadBadge();
    }
  } catch (err) {
    toast(err.message);
  }
  setTimeout(() => {
    state.deckIndex += 1;
    if (state.deckIndex >= state.deck.length) loadDeck();
    else renderCard();
  }, 260);
}

$('#likeBtn').addEventListener('click', () => swipe('like'));
$('#passBtn').addEventListener('click', () => swipe('pass'));
$('#superlikeBtn').addEventListener('click', () => swipe('superlike'));
$('#applyFiltersBtn').addEventListener('click', loadDeck);
document.addEventListener('keydown', (e) => {
  if ($('#appView').hidden || $('#discoverView').hidden) return;
  if (e.key === 'ArrowRight') swipe('like');
  if (e.key === 'ArrowLeft') swipe('pass');
});

/* ---------- Chặn / báo cáo ---------- */
async function blockUser(userId, name) {
  if (!confirm(`Chặn ${name}? Hai bạn sẽ không thấy nhau nữa và cuộc trò chuyện (nếu có) sẽ đóng.`)) return false;
  try {
    await api('/api/block', { method: 'POST', body: JSON.stringify({ userId }) });
    toast(`Đã chặn ${name}.`);
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  }
}

function openReport(userId) {
  state.reportTargetId = userId;
  $('#reportDetails').value = '';
  $('#reportAlsoBlock').checked = true;
  $('#reportModal').hidden = false;
}

$('#submitReportBtn').addEventListener('click', async () => {
  const userId = state.reportTargetId;
  if (!userId) return;
  try {
    const data = await api('/api/report', {
      method: 'POST',
      body: JSON.stringify({
        userId,
        reason: $('#reportReason').value,
        details: $('#reportDetails').value.trim(),
      }),
    });
    if ($('#reportAlsoBlock').checked) {
      await api('/api/block', { method: 'POST', body: JSON.stringify({ userId }) });
    }
    $('#reportModal').hidden = true;
    toast(data.message);
    afterSafetyAction(userId);
  } catch (err) {
    toast(err.message);
  }
});

function afterSafetyAction(userId) {
  const card = currentCard();
  if (card && card.id === userId) {
    state.deckIndex += 1;
    renderCard();
  }
  if (state.activeProfile && state.activeProfile.id === userId) {
    closeChat();
    loadMatches();
  }
  refreshUnreadBadge();
}

$('#blockCardBtn').addEventListener('click', async () => {
  const profile = currentCard();
  if (profile && (await blockUser(profile.id, profile.displayName))) afterSafetyAction(profile.id);
});
$('#reportCardBtn').addEventListener('click', () => {
  const profile = currentCard();
  if (profile) openReport(profile.id);
});

/* ---------- Match & chat ---------- */
async function loadMatches() {
  try {
    const data = await api('/api/matches');
    state.matches = data.matches;
    renderMatches();
    updateBadge();
  } catch (err) {
    toast(err.message);
  }
}

function renderMatches() {
  const list = $('#matchesList');
  if (!state.matches.length) {
    list.innerHTML = `<div class="empty-state">
      <div style="font-size:2.4rem">💌</div>
      <p>Chưa có match nào. Qua mục Khám phá và bấm ♥ nhé!</p></div>`;
    return;
  }
  list.innerHTML = state.matches.map((m) => `
    <button class="match-item ${m.matchId === state.activeMatchId ? 'active' : ''}" data-match-id="${m.matchId}">
      <span class="avatar" style="${avatarStyle(m.profile)}">${initials(m.profile)}</span>
      <span class="match-meta">
        <span class="match-name">${esc(m.profile.displayName)}</span><br />
        <span class="match-last">${m.lastMessage ? esc((m.lastMessage.mine ? 'Bạn: ' : '') + m.lastMessage.body) : 'Hãy chào nhau một tiếng 👋'}</span>
      </span>
      ${m.unread ? `<span class="unread-dot">${m.unread}</span>` : ''}
    </button>`).join('');
  list.querySelectorAll('[data-match-id]').forEach((btn) => {
    btn.addEventListener('click', () => openChat(Number(btn.dataset.matchId)));
  });
}

function updateBadge() {
  const total = state.matches.reduce((sum, m) => sum + (m.unread || 0), 0);
  const badge = $('#unreadBadge');
  badge.textContent = total;
  badge.hidden = total === 0;
}

async function refreshUnreadBadge() {
  try {
    const data = await api('/api/matches');
    state.matches = data.matches;
    updateBadge();
  } catch { /* chưa đăng nhập hoặc lỗi mạng: bỏ qua */ }
}

function appendMessages(messages) {
  const box = $('#chatMessages');
  for (const msg of messages) {
    const div = document.createElement('div');
    div.className = 'bubble' + (msg.mine ? ' mine' : '');
    div.textContent = msg.body;
    box.appendChild(div);
    state.lastMessageId = Math.max(state.lastMessageId, msg.id);
  }
  if (messages.length) box.scrollTop = box.scrollHeight;
}

async function fetchMessages() {
  if (!state.activeMatchId) return;
  try {
    const data = await api(`/api/matches/${state.activeMatchId}/messages?afterId=${state.lastMessageId}`);
    appendMessages(data.messages);
  } catch {
    stopPolling();
  }
}

function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

async function openChat(matchId) {
  const match = state.matches.find((m) => m.matchId === matchId);
  if (!match) return;
  state.activeMatchId = matchId;
  state.activeProfile = match.profile;
  state.lastMessageId = 0;
  $('#chatTitle').textContent = match.profile.displayName;
  $('#chatMessages').innerHTML = '';
  $('#chatPane').hidden = false;
  document.querySelector('.matches-layout').classList.add('chat-open');
  renderMatches();
  await fetchMessages();
  stopPolling();
  state.pollTimer = setInterval(fetchMessages, 3000);
  $('#chatInput').focus();
  refreshUnreadBadge();
}

function closeChat() {
  state.activeMatchId = null;
  state.activeProfile = null;
  $('#chatPane').hidden = true;
  document.querySelector('.matches-layout').classList.remove('chat-open');
  stopPolling();
}

$('#chatBackBtn').addEventListener('click', closeChat);

$('#chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#chatInput');
  const body = input.value.trim();
  if (!body || !state.activeMatchId) return;
  input.value = '';
  try {
    const data = await api(`/api/matches/${state.activeMatchId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
    appendMessages([data.message]);
    loadMatches();
  } catch (err) {
    toast(err.message);
    input.value = body;
  }
});

$('#unmatchBtn').addEventListener('click', async () => {
  if (!state.activeMatchId) return;
  if (!confirm('Hủy match? Cuộc trò chuyện sẽ đóng với cả hai.')) return;
  try {
    await api(`/api/matches/${state.activeMatchId}/unmatch`, { method: 'POST', body: '{}' });
    closeChat();
    loadMatches();
    toast('Đã hủy match.');
  } catch (err) {
    toast(err.message);
  }
});

$('#blockChatBtn').addEventListener('click', async () => {
  if (state.activeProfile && (await blockUser(state.activeProfile.id, state.activeProfile.displayName))) {
    afterSafetyAction(state.activeProfile.id);
  }
});
$('#reportChatBtn').addEventListener('click', () => {
  if (state.activeProfile) openReport(state.activeProfile.id);
});

/* ---------- Hồ sơ ---------- */
function fillProfileForm() {
  const me = state.me;
  $('#profileEmailLabel').textContent = `Đăng nhập bằng ${me.email} (email không hiển thị cho người khác)`;
  const form = $('#profileForm');
  form.displayName.value = me.displayName || '';
  form.birthYear.value = me.birthYear || '';
  if (me.cohort) form.cohort.value = String(me.cohort);
  if (me.gender) form.gender.value = me.gender;
  if (me.lookingFor) form.lookingFor.value = me.lookingFor;
  if (me.faculty) form.faculty.value = me.faculty;
  form.bio.value = me.bio || '';
  form.interests.value = (me.interests || []).join(', ');
  form.visible.checked = me.visible !== false;
  renderMyAvatar();
}

function renderMyAvatar() {
  const el = $('#myAvatar');
  const me = { ...state.me, displayName: state.me.displayName || state.me.email };
  el.setAttribute('style', avatarStyle(me));
  el.textContent = initials(me);
}

$('#profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  $('#profileError').textContent = '';
  const payload = {
    displayName: form.displayName.value.trim(),
    birthYear: Number(form.birthYear.value),
    cohort: Number(form.cohort.value),
    gender: form.gender.value,
    lookingFor: form.lookingFor.value,
    faculty: form.faculty.value,
    bio: form.bio.value.trim(),
    interests: form.interests.value.split(',').map((s) => s.trim()).filter(Boolean),
    visible: form.visible.checked,
  };
  try {
    const data = await api('/api/profile', { method: 'PUT', body: JSON.stringify(payload) });
    state.me = data.user;
    $('#profileHeading').textContent = 'Hồ sơ của bạn';
    renderMyAvatar();
    toast('Đã lưu hồ sơ.');
    showView('discoverView');
  } catch (err) {
    $('#profileError').textContent = err.message;
  }
});

$('#photoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const formData = new FormData();
  formData.append('photo', file);
  try {
    const res = await fetch('/api/profile/photo', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Tải ảnh thất bại.');
    state.me = data.user;
    renderMyAvatar();
    toast('Đã cập nhật ảnh.');
  } catch (err) {
    toast(err.message);
  } finally {
    e.target.value = '';
  }
});

$('#removePhotoBtn').addEventListener('click', async () => {
  try {
    await api('/api/profile/photo', { method: 'DELETE' });
    state.me.photoUrl = null;
    renderMyAvatar();
    toast('Đã xóa ảnh.');
  } catch (err) {
    toast(err.message);
  }
});

$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); } catch { /* vẫn thoát ở client */ }
  location.reload();
});

/* ---------- Khởi tạo ---------- */
async function init() {
  try {
    state.meta = await api('/api/meta');
  } catch { /* dùng mặc định rỗng */ }

  const facultyOptions = state.meta.faculties
    .map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join('');
  $('#facultySelect').innerHTML = facultyOptions;
  $('#filterFaculty').innerHTML = '<option value="">Mọi khoa</option>' + facultyOptions;

  const thisYear = new Date().getFullYear();
  const cohorts = [];
  for (let y = thisYear; y >= thisYear - 7; y -= 1) cohorts.push(y);
  $('#cohortSelect').innerHTML = cohorts.map((y) => `<option value="${y}">Khóa ${y}</option>`).join('');
  $('#filterCohort').innerHTML =
    '<option value="">Mọi khóa</option>' + cohorts.map((y) => `<option value="${y}">Khóa ${y}</option>`).join('');

  $('#reportReason').innerHTML = state.meta.reportReasons
    .map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('');

  try {
    const data = await api('/api/me');
    state.me = data.user;
    enterApp();
  } catch {
    /* chưa đăng nhập: ở lại trang giới thiệu */
  }
}

init();
