'use strict';

// Nạp .env thủ công (không cần thêm thư viện dotenv).
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

const { createApp } = require('./src/app');

const allowedDomains = (process.env.ALLOWED_EMAIL_DOMAINS || 'hanu.edu.vn')
  .split(',')
  .map((d) => d.trim().toLowerCase())
  .filter(Boolean);

const { app } = createApp({
  allowedDomains,
  databasePath: process.env.DATABASE_PATH || './data/hanu-dating.db',
  uploadDir: process.env.UPLOAD_DIR || './uploads',
  adminToken: process.env.ADMIN_TOKEN || '',
  sessionDays: Number(process.env.SESSION_DAYS) || 30,
  cookieSecure: process.env.NODE_ENV === 'production',
  trustProxy: process.env.NODE_ENV === 'production',
  mailerConfig: {
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: Number(process.env.SMTP_PORT) || 587,
    smtpSecure: String(process.env.SMTP_SECURE).toLowerCase() === 'true',
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    mailFrom: process.env.MAIL_FROM || '',
    allowDevOtpLog:
      String(process.env.ALLOW_DEV_OTP_LOG).toLowerCase() === 'true' &&
      process.env.NODE_ENV !== 'production',
  },
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`HanU Dating đang chạy tại http://localhost:${port}`);
  if (!process.env.SMTP_HOST) {
    console.log(
      'Cảnh báo: chưa cấu hình SMTP — mã OTP sẽ không gửi được qua email thật. ' +
        'Xem README.md mục "Cấu hình gửi email OTP".'
    );
  }
});
