'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../src/app');

const ADMIN_TOKEN = 'test-admin-token-0123456789abcdef';
const sentOtps = new Map(); // email -> code (mailer stub, KHÔNG gửi email thật)

const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanu-dating-test-'));
const { app, db } = createApp({
  databasePath: ':memory:',
  uploadDir,
  allowedDomains: ['hanu.edu.vn'],
  adminToken: ADMIN_TOKEN,
  cookieSecure: false,
  otpCooldownMs: 0,
  disableRateLimit: true,
  mailer: {
    configured: true,
    async sendOtp(email, code) {
      sentOtps.set(email, code);
    },
  },
});

let server;
let base;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server.close();
  db.close();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

// Client nhỏ giữ cookie phiên như trình duyệt.
function makeClient() {
  let cookie = '';
  return {
    async call(method, urlPath, body) {
      const res = await fetch(base + urlPath, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data };
    },
    get cookie() { return cookie; },
  };
}

async function login(email) {
  const client = makeClient();
  const req = await client.call('POST', '/api/auth/request-otp', { email, ageConfirmed: true });
  assert.equal(req.status, 200);
  const code = sentOtps.get(email);
  assert.match(code, /^\d{6}$/, 'mailer stub phải bắt được mã OTP 6 số');
  const verify = await client.call('POST', '/api/auth/verify-otp', { email, code });
  assert.equal(verify.status, 200);
  assert.equal(verify.data.user.email, email);
  return { client, user: verify.data.user };
}

const thisYear = new Date().getFullYear();
function profilePayload(overrides = {}) {
  return {
    displayName: 'Người Dùng Test',
    birthYear: thisYear - 21,
    gender: 'female',
    lookingFor: 'everyone',
    faculty: 'Khoa Tiếng Anh',
    cohort: thisYear - 2,
    bio: 'Xin chào!',
    interests: ['Cà phê', 'Đọc sách'],
    visible: true,
    ...overrides,
  };
}

test('health + meta công khai', async () => {
  const client = makeClient();
  const health = await client.call('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  const meta = await client.call('GET', '/api/meta');
  assert.ok(meta.data.faculties.length > 5);
  assert.deepEqual(meta.data.allowedDomains, ['hanu.edu.vn']);
});

test('email ngoài HanU bị từ chối, chưa xác nhận 18+ bị từ chối', async () => {
  const client = makeClient();
  const gmail = await client.call('POST', '/api/auth/request-otp', {
    email: 'someone@gmail.com', ageConfirmed: true,
  });
  assert.equal(gmail.status, 400);
  assert.equal(sentOtps.has('someone@gmail.com'), false);

  const noAge = await client.call('POST', '/api/auth/request-otp', {
    email: 'sv001@hanu.edu.vn', ageConfirmed: false,
  });
  assert.equal(noAge.status, 400);
});

test('OTP: mã sai bị từ chối, mã đúng đăng nhập được', async () => {
  const email = 'sv.otp@hanu.edu.vn';
  const client = makeClient();
  await client.call('POST', '/api/auth/request-otp', { email, ageConfirmed: true });
  const code = sentOtps.get(email);
  const wrong = code === '000000' ? '111111' : '000000';
  const bad = await client.call('POST', '/api/auth/verify-otp', { email, code: wrong });
  assert.equal(bad.status, 400);

  const good = await client.call('POST', '/api/auth/verify-otp', { email, code });
  assert.equal(good.status, 200);
  assert.ok(client.cookie.includes('hanu_session='));

  // Mã đã dùng không dùng lại được.
  const reuse = await makeClient().call('POST', '/api/auth/verify-otp', { email, code });
  assert.equal(reuse.status, 400);
});

test('OTP hết hạn bị từ chối', async () => {
  const email = 'sv.expired@hanu.edu.vn';
  const client = makeClient();
  await client.call('POST', '/api/auth/request-otp', { email, ageConfirmed: true });
  const code = sentOtps.get(email);
  db.prepare('UPDATE otp_codes SET expires_at = ? WHERE email = ?').run(Date.now() - 1000, email);
  const res = await client.call('POST', '/api/auth/verify-otp', { email, code });
  assert.equal(res.status, 400);
});

test('tạo hồ sơ: dưới 18 tuổi bị từ chối, hợp lệ thì lưu được', async () => {
  const { client } = await login('sv.profile@hanu.edu.vn');
  const underage = await client.call('PUT', '/api/profile', profilePayload({ birthYear: thisYear - 17 }));
  assert.equal(underage.status, 400);

  const ok = await client.call('PUT', '/api/profile', profilePayload({ displayName: 'Linh Test' }));
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.profileComplete, true);
  assert.equal(ok.data.user.age, 21);
});

test('tải ảnh hồ sơ: chỉ nhận ảnh, tối đa 5MB', async () => {
  const { client } = await login('sv.photo@hanu.edu.vn');
  await client.call('PUT', '/api/profile', profilePayload());

  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  );
  const form = new FormData();
  form.append('photo', new Blob([pngBytes], { type: 'image/png' }), 'avatar.png');
  const res = await fetch(base + '/api/profile/photo', {
    method: 'POST',
    headers: { Cookie: client.cookie },
    body: form,
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.match(data.user.photoUrl, /^\/uploads\/[a-f0-9]+\.png$/);

  const badForm = new FormData();
  badForm.append('photo', new Blob(['not an image'], { type: 'text/plain' }), 'x.txt');
  const badRes = await fetch(base + '/api/profile/photo', {
    method: 'POST',
    headers: { Cookie: client.cookie },
    body: badForm,
  });
  assert.equal(badRes.status, 400);
});

test('luồng chính: khám phá -> thích 2 chiều -> match -> chat -> chặn', async () => {
  const a = await login('sv.a@hanu.edu.vn');
  const b = await login('sv.b@hanu.edu.vn');
  await a.client.call('PUT', '/api/profile', profilePayload({ displayName: 'Bạn A', gender: 'female' }));
  await b.client.call('PUT', '/api/profile', profilePayload({
    displayName: 'Bạn B', gender: 'male', faculty: 'Khoa Công nghệ Thông tin',
  }));

  // A thấy B trong khám phá; lọc theo khoa hoạt động.
  const deck = await a.client.call('GET', '/api/discover');
  assert.ok(deck.data.profiles.some((p) => p.id === b.user.id));
  const filtered = await a.client.call('GET', '/api/discover?faculty=' + encodeURIComponent('Khoa Tiếng Nhật'));
  assert.ok(!filtered.data.profiles.some((p) => p.id === b.user.id));

  // Chưa match thì không có cuộc trò chuyện để nhắn.
  const noChat = await a.client.call('POST', '/api/matches/99999/messages', { body: 'hi' });
  assert.equal(noChat.status, 404);
  const matchesBefore = await a.client.call('GET', '/api/matches');
  assert.equal(matchesBefore.data.matches.length, 0);

  // A thích B: chưa match. B thích lại A: match!
  const swipeA = await a.client.call('POST', '/api/swipe', { targetId: b.user.id, action: 'like' });
  assert.equal(swipeA.data.matched, false);
  const swipeB = await b.client.call('POST', '/api/swipe', { targetId: a.user.id, action: 'superlike' });
  assert.equal(swipeB.data.matched, true);
  const matchId = swipeB.data.matchId;

  // Đã quẹt rồi thì không hiện lại trong khám phá.
  const deckAfter = await a.client.call('GET', '/api/discover');
  assert.ok(!deckAfter.data.profiles.some((p) => p.id === b.user.id));

  // Chat 2 chiều + đếm chưa đọc.
  const sent = await a.client.call('POST', `/api/matches/${matchId}/messages`, { body: 'Chào bạn B!' });
  assert.equal(sent.status, 201);
  const bMatches = await b.client.call('GET', '/api/matches');
  assert.equal(bMatches.data.matches[0].unread, 1);
  const bInbox = await b.client.call('GET', `/api/matches/${matchId}/messages`);
  assert.equal(bInbox.data.messages.length, 1);
  assert.equal(bInbox.data.messages[0].mine, false);
  const reply = await b.client.call('POST', `/api/matches/${matchId}/messages`, { body: 'Chào A nhé!' });
  assert.equal(reply.status, 201);

  // Người ngoài cuộc không đọc/gửi được.
  const outsider = await login('sv.outsider@hanu.edu.vn');
  const peek = await outsider.client.call('GET', `/api/matches/${matchId}/messages`);
  assert.equal(peek.status, 404);

  // Báo cáo được lưu; admin xem được.
  const report = await a.client.call('POST', '/api/report', {
    userId: b.user.id, reason: 'Spam / quảng cáo', details: 'Test báo cáo',
  });
  assert.equal(report.status, 201);
  const adminReports = await fetch(base + '/api/admin/reports', {
    headers: { 'x-admin-token': ADMIN_TOKEN },
  });
  assert.equal(adminReports.status, 200);
  const reportsData = await adminReports.json();
  assert.ok(reportsData.reports.some((r) => r.reported.id === b.user.id));
  const noToken = await fetch(base + '/api/admin/reports');
  assert.equal(noToken.status, 401);

  // Chặn: mất quyền chat cả hai phía, biến mất khỏi match list.
  const block = await a.client.call('POST', '/api/block', { userId: b.user.id });
  assert.equal(block.status, 200);
  const afterBlockSend = await b.client.call('POST', `/api/matches/${matchId}/messages`, { body: 'alo?' });
  assert.equal(afterBlockSend.status, 404);
  const aMatches = await a.client.call('GET', '/api/matches');
  assert.equal(aMatches.data.matches.length, 0);
});

test('admin khóa tài khoản: mất phiên, không gửi OTP, không xuất hiện', async () => {
  const bad = await login('sv.bad@hanu.edu.vn');
  await bad.client.call('PUT', '/api/profile', profilePayload({ displayName: 'Người Xấu' }));

  const banRes = await fetch(base + `/api/admin/users/${bad.user.id}/ban`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
    body: JSON.stringify({ banned: true }),
  });
  assert.equal(banRes.status, 200);

  // Phiên cũ bị hủy.
  const me = await bad.client.call('GET', '/api/me');
  assert.equal(me.status, 401);

  // Xin OTP mới: phản hồi chung chung nhưng KHÔNG gửi mã.
  sentOtps.delete('sv.bad@hanu.edu.vn');
  const req = await makeClient().call('POST', '/api/auth/request-otp', {
    email: 'sv.bad@hanu.edu.vn', ageConfirmed: true,
  });
  assert.equal(req.status, 200);
  assert.equal(sentOtps.has('sv.bad@hanu.edu.vn'), false);

  // Người khác không thấy hồ sơ bị khóa.
  const viewer = await login('sv.viewer@hanu.edu.vn');
  await viewer.client.call('PUT', '/api/profile', profilePayload({ displayName: 'Người Xem' }));
  const deck = await viewer.client.call('GET', '/api/discover');
  assert.ok(!deck.data.profiles.some((p) => p.id === bad.user.id));

  // Mở khóa thì đăng nhập lại được.
  await fetch(base + `/api/admin/users/${bad.user.id}/ban`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
    body: JSON.stringify({ banned: false }),
  });
  const relogin = await login('sv.bad@hanu.edu.vn');
  assert.equal(relogin.user.email, 'sv.bad@hanu.edu.vn');
});

test('hồ sơ ẩn (visible=false) không xuất hiện trong khám phá', async () => {
  const hidden = await login('sv.hidden@hanu.edu.vn');
  await hidden.client.call('PUT', '/api/profile', profilePayload({ displayName: 'Người Ẩn', visible: false }));
  const viewer = await login('sv.viewer2@hanu.edu.vn');
  await viewer.client.call('PUT', '/api/profile', profilePayload({ displayName: 'Người Xem 2' }));
  const deck = await viewer.client.call('GET', '/api/discover');
  assert.ok(!deck.data.profiles.some((p) => p.id === hidden.user.id));
});

test('chưa đăng nhập thì API riêng tư trả 401', async () => {
  const client = makeClient();
  for (const urlPath of ['/api/me', '/api/discover', '/api/matches']) {
    const res = await client.call('GET', urlPath);
    assert.equal(res.status, 401, urlPath);
  }
});
