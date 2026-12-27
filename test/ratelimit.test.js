'use strict';

// Test hồi quy: rate-limit BẬT như khi chạy thật (test chính tắt để chạy nhanh).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../src/app');

test('OTP request hoạt động khi rate-limit bật và chặn khi spam', async () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanu-rl-test-'));
  let sent = 0;
  const { app, db } = createApp({
    databasePath: ':memory:',
    uploadDir,
    allowedDomains: ['hanu.edu.vn'],
    adminToken: 'test-admin-token-0123456789abcdef',
    cookieSecure: false,
    otpCooldownMs: 0,
    disableRateLimit: false,
    mailer: { configured: true, async sendOtp() { sent += 1; } },
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const statuses = [];
    for (let i = 0; i < 7; i += 1) {
      const res = await fetch(base + '/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'spam@hanu.edu.vn', ageConfirmed: true }),
      });
      statuses.push(res.status);
    }
    // 5 lần đầu OK, sau đó bị rate-limit (429).
    assert.deepEqual(statuses.slice(0, 5), [200, 200, 200, 200, 200]);
    assert.ok(statuses.slice(5).every((s) => s === 429), `statuses: ${statuses}`);
    assert.equal(sent, 5);
  } finally {
    server.close();
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  }
});
