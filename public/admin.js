'use strict';

const $ = (sel) => document.querySelector(sel);

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  setTimeout(() => { el.hidden = true; }, 3000);
}

function token() {
  return $('#tokenInput').value.trim();
}

async function adminApi(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', 'x-admin-token': token() },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Đã có lỗi xảy ra.');
  return data;
}

async function loadAll() {
  $('#adminError').textContent = '';
  sessionStorage.setItem('hanu_admin_token', token());
  try {
    const [reportsData, bannedData] = await Promise.all([
      adminApi('/api/admin/reports'),
      adminApi('/api/admin/users?banned=1'),
    ]);
    renderReports(reportsData.reports);
    renderBanned(bannedData.users);
  } catch (err) {
    $('#adminError').textContent = err.message;
  }
}

function renderReports(reports) {
  const box = $('#reportsList');
  if (!reports.length) {
    box.innerHTML = '<p class="muted">Chưa có báo cáo nào. 🎉</p>';
    return;
  }
  box.innerHTML = reports.map((r) => `
    <article class="report-card">
      <strong>${esc(r.reason)}</strong>
      <span class="meta">· ${new Date(r.createdAt).toLocaleString('vi-VN')} · trạng thái: ${esc(r.status)}</span>
      <p class="meta">Người báo cáo: ${esc(r.reporter.displayName || '')} (${esc(r.reporter.email)})<br />
      Bị báo cáo: <strong>${esc(r.reported.displayName || '')}</strong> (${esc(r.reported.email)})
      ${r.reported.banned ? '· <strong>ĐÃ KHÓA</strong>' : ''}</p>
      ${r.details ? `<p>${esc(r.details)}</p>` : ''}
      <div class="admin-actions">
        ${r.reported.banned
          ? `<button class="btn btn-ghost" data-unban="${r.reported.id}">Mở khóa tài khoản</button>`
          : `<button class="btn btn-primary" data-ban="${r.reported.id}">Khóa tài khoản này</button>`}
        <button class="btn btn-ghost" data-reviewed="${r.id}">Đánh dấu đã xử lý</button>
        <button class="btn btn-ghost" data-dismissed="${r.id}">Bỏ qua báo cáo</button>
      </div>
    </article>`).join('');
  bindActions(box);
}

function renderBanned(users) {
  const box = $('#bannedList');
  if (!users.length) {
    box.innerHTML = '<p class="muted">Không có tài khoản nào bị khóa.</p>';
    return;
  }
  box.innerHTML = users.map((u) => `
    <article class="report-card">
      <strong>${esc(u.displayName || '(chưa có hồ sơ)')}</strong>
      <span class="meta">· ${esc(u.email)}${u.faculty ? ' · ' + esc(u.faculty) : ''}</span>
      <div class="admin-actions">
        <button class="btn btn-ghost" data-unban="${u.id}">Mở khóa</button>
      </div>
    </article>`).join('');
  bindActions(box);
}

function bindActions(box) {
  box.querySelectorAll('[data-ban]').forEach((btn) =>
    btn.addEventListener('click', () => setBan(Number(btn.dataset.ban), true)));
  box.querySelectorAll('[data-unban]').forEach((btn) =>
    btn.addEventListener('click', () => setBan(Number(btn.dataset.unban), false)));
  box.querySelectorAll('[data-reviewed]').forEach((btn) =>
    btn.addEventListener('click', () => setStatus(Number(btn.dataset.reviewed), 'reviewed')));
  box.querySelectorAll('[data-dismissed]').forEach((btn) =>
    btn.addEventListener('click', () => setStatus(Number(btn.dataset.dismissed), 'dismissed')));
}

async function setBan(userId, banned) {
  try {
    await adminApi(`/api/admin/users/${userId}/ban`, {
      method: 'POST',
      body: JSON.stringify({ banned }),
    });
    toast(banned ? 'Đã khóa tài khoản.' : 'Đã mở khóa tài khoản.');
    loadAll();
  } catch (err) {
    toast(err.message);
  }
}

async function setStatus(reportId, status) {
  try {
    await adminApi(`/api/admin/reports/${reportId}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    loadAll();
  } catch (err) {
    toast(err.message);
  }
}

$('#loadBtn').addEventListener('click', loadAll);
const saved = sessionStorage.getItem('hanu_admin_token');
if (saved) {
  $('#tokenInput').value = saved;
  loadAll();
}
