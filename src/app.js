'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');

// Chuẩn hóa IP làm khóa rate-limit: bỏ tiền tố IPv4-mapped, gộp IPv6 theo /64
// để một người không né giới hạn bằng cách đổi địa chỉ trong cùng mạng con.
function ipKey(req) {
  let ip = String(req.ip || 'unknown');
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip.includes(':')) ip = ip.split(':').slice(0, 4).join(':') + '::/64';
  return ip;
}
const multer = require('multer');

const { openDb } = require('./db');
const { createMailer } = require('./mailer');

// Danh sách khoa/ngành gợi ý của HanU — sửa thoải mái cho khớp thực tế.
const FACULTIES = [
  'Khoa Tiếng Anh',
  'Khoa Tiếng Trung Quốc',
  'Khoa Tiếng Nhật',
  'Khoa Tiếng Hàn Quốc',
  'Khoa Tiếng Pháp',
  'Khoa Tiếng Đức',
  'Khoa Tiếng Nga',
  'Khoa Tiếng Tây Ban Nha',
  'Khoa Tiếng Bồ Đào Nha',
  'Khoa Tiếng Ý',
  'Khoa Công nghệ Thông tin',
  'Khoa Quản trị Kinh doanh và Du lịch',
  'Khoa Kế toán - Kiểm toán',
  'Khoa Tài chính - Ngân hàng',
  'Khoa Quốc tế học',
  'Khoa Việt Nam học',
  'Khoa Giáo dục Chính trị',
  'Khoa Truyền thông và Văn hóa Đối ngoại',
  'Khác',
];

const REPORT_REASONS = [
  'Quấy rối / xúc phạm',
  'Ảnh hoặc hồ sơ giả mạo',
  'Nội dung không phù hợp',
  'Spam / quảng cáo',
  'Lừa đảo',
  'Khác',
];

const SESSION_COOKIE = 'hanu_session';
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function cleanString(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function ageFromBirthYear(birthYear) {
  return new Date().getFullYear() - birthYear;
}

function publicProfile(row) {
  if (!row) return null;
  let interests = [];
  try {
    interests = JSON.parse(row.interests || '[]');
  } catch {
    interests = [];
  }
  return {
    id: row.id,
    displayName: row.display_name,
    birthYear: row.birth_year,
    age: row.birth_year ? ageFromBirthYear(row.birth_year) : null,
    gender: row.gender,
    lookingFor: row.looking_for,
    faculty: row.faculty,
    cohort: row.cohort,
    bio: row.bio || '',
    interests,
    photoUrl: row.photo_path ? `/uploads/${row.photo_path}` : null,
    visible: row.visible === 1,
    profileComplete: row.profile_complete === 1,
  };
}

function createApp(options = {}) {
  const config = {
    allowedDomains: options.allowedDomains || ['hanu.edu.vn'],
    databasePath: options.databasePath || ':memory:',
    uploadDir: options.uploadDir || path.join(__dirname, '..', 'uploads'),
    adminToken: options.adminToken || '',
    sessionDays: options.sessionDays || 30,
    cookieSecure: options.cookieSecure ?? process.env.NODE_ENV === 'production',
    otpCooldownMs: options.otpCooldownMs ?? 60 * 1000,
    disableRateLimit: options.disableRateLimit || false,
    trustProxy: options.trustProxy || false,
  };

  const db = options.db || openDb(config.databasePath);
  const mailer = options.mailer || createMailer(options.mailerConfig || {});

  fs.mkdirSync(config.uploadDir, { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    })
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const noopLimiter = (req, res, next) => next();
  const otpRequestLimiter = config.disableRateLimit
    ? noopLimiter
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 5,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        // Khóa theo IP + email để mạng ký túc xá dùng chung IP không chặn lẫn nhau.
        keyGenerator: (req) =>
          `${ipKey(req)}:${String(req.body?.email || '').toLowerCase()}`,
        message: { error: 'Bạn yêu cầu mã quá nhiều lần. Vui lòng thử lại sau ít phút.' },
      });
  const otpVerifyLimiter = config.disableRateLimit
    ? noopLimiter
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 20,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        keyGenerator: (req) =>
          `${ipKey(req)}:${String(req.body?.email || '').toLowerCase()}`,
        message: { error: 'Thử quá nhiều lần. Vui lòng thử lại sau ít phút.' },
      });

  // ---------- helpers ----------
  function normalizeEmail(value) {
    return cleanString(value, 254).toLowerCase();
  }

  function emailAllowed(email) {
    const match = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/.exec(email);
    if (!match) return false;
    return config.allowedDomains.includes(match[1].toLowerCase());
  }

  function getOrCreateUser(email) {
    const now = Date.now();
    db.prepare(
      `INSERT INTO users (email, created_at, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(email) DO NOTHING`
    ).run(email, now, now);
    return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  }

  function requireAuth(req, res, next) {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return res.status(401).json({ error: 'Bạn cần đăng nhập.' });
    const session = db
      .prepare('SELECT * FROM sessions WHERE token_hash = ?')
      .get(sha256(token));
    if (!session || session.expires_at < Date.now()) {
      if (session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.token_hash);
      return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id);
    if (!user || user.banned === 1) {
      return res.status(403).json({ error: 'Tài khoản không thể sử dụng dịch vụ.' });
    }
    req.user = user;
    req.sessionTokenHash = session.token_hash;
    next();
  }

  function requireAdmin(req, res, next) {
    const provided = String(req.get('x-admin-token') || '');
    const expected = config.adminToken;
    const ok =
      expected.length >= 16 &&
      provided.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
    if (!ok) return res.status(401).json({ error: 'Token quản trị không đúng.' });
    next();
  }

  function isBlockedEitherWay(a, b) {
    const row = db
      .prepare(
        `SELECT 1 FROM blocks
         WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`
      )
      .get(a, b, b, a);
    return Boolean(row);
  }

  function getMatchForUser(matchId, userId) {
    return db
      .prepare(
        `SELECT * FROM matches WHERE id = ? AND active = 1 AND (user1_id = ? OR user2_id = ?)`
      )
      .get(matchId, userId, userId);
  }

  // ---------- public ----------
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'hanu-dating' });
  });

  app.get('/api/meta', (req, res) => {
    res.json({
      faculties: FACULTIES,
      reportReasons: REPORT_REASONS,
      allowedDomains: config.allowedDomains,
    });
  });

  // ---------- OTP login ----------
  app.post('/api/auth/request-otp', otpRequestLimiter, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (req.body?.ageConfirmed !== true) {
      return res.status(400).json({ error: 'Bạn cần xác nhận đã đủ 18 tuổi.' });
    }
    if (!emailAllowed(email)) {
      return res.status(400).json({
        error: `Chỉ email sinh viên HanU (${config.allowedDomains
          .map((d) => '@' + d)
          .join(', ')}) mới đăng nhập được.`,
      });
    }

    // Phản hồi chung chung từ đây trở đi: không lộ tài khoản có tồn tại/bị khóa hay không.
    const generic = {
      ok: true,
      message: 'Nếu email hợp lệ, mã xác thực đã được gửi. Hãy kiểm tra hộp thư (kể cả mục Spam).',
    };

    const user = getOrCreateUser(email);
    if (user.banned === 1) return res.json(generic);

    const now = Date.now();
    const last = db
      .prepare('SELECT * FROM otp_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1')
      .get(email);
    if (last && now - last.created_at < config.otpCooldownMs) {
      return res.json(generic); // đang trong thời gian chờ gửi lại
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const salt = crypto.randomBytes(16).toString('hex');
    db.prepare('UPDATE otp_codes SET consumed = 1 WHERE email = ? AND consumed = 0').run(email);
    db.prepare(
      `INSERT INTO otp_codes (email, code_hash, salt, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(email, sha256(salt + ':' + code), salt, now + OTP_TTL_MS, now);

    try {
      await mailer.sendOtp(email, code);
    } catch (err) {
      console.error('Không gửi được email OTP:', err.message);
    }
    return res.json(generic);
  });

  app.post('/api/auth/verify-otp', otpVerifyLimiter, (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const code = cleanString(req.body?.code, 10);
    const fail = () =>
      res.status(400).json({ error: 'Mã không đúng hoặc đã hết hạn. Vui lòng thử lại.' });

    if (!emailAllowed(email) || !/^\d{6}$/.test(code)) return fail();

    const otp = db
      .prepare(
        `SELECT * FROM otp_codes WHERE email = ? AND consumed = 0
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(email);
    if (!otp || otp.expires_at < Date.now() || otp.attempts >= OTP_MAX_ATTEMPTS) return fail();

    const candidate = sha256(otp.salt + ':' + code);
    const matches =
      candidate.length === otp.code_hash.length &&
      crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(otp.code_hash));
    if (!matches) {
      db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(otp.id);
      return fail();
    }

    db.prepare('UPDATE otp_codes SET consumed = 1 WHERE id = ?').run(otp.id);
    const user = getOrCreateUser(email);
    if (user.banned === 1) {
      return res.status(403).json({ error: 'Tài khoản không thể đăng nhập.' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const expiresAt = now + config.sessionDays * 24 * 60 * 60 * 1000;
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ).run(sha256(token), user.id, expiresAt, now);

    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
      path: '/',
      maxAge: config.sessionDays * 24 * 60 * 60 * 1000,
    });
    return res.json({ ok: true, user: { ...publicProfile(user), email: user.email } });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/me', requireAuth, (req, res) => {
    res.json({ user: { ...publicProfile(req.user), email: req.user.email } });
  });

  // ---------- profile ----------
  app.put('/api/profile', requireAuth, (req, res) => {
    const displayName = cleanString(req.body?.displayName, 50);
    const birthYear = Number(req.body?.birthYear);
    const gender = cleanString(req.body?.gender, 20);
    const lookingFor = cleanString(req.body?.lookingFor, 20);
    const faculty = cleanString(req.body?.faculty, 100);
    const cohort = Number(req.body?.cohort);
    const bio = cleanString(req.body?.bio, 500);
    const visible = req.body?.visible !== false;
    let interests = Array.isArray(req.body?.interests) ? req.body.interests : [];
    interests = [...new Set(interests.map((i) => cleanString(i, 30)).filter(Boolean))].slice(0, 10);

    const thisYear = new Date().getFullYear();
    if (displayName.length < 2) return res.status(400).json({ error: 'Tên hiển thị quá ngắn.' });
    if (!Number.isInteger(birthYear) || ageFromBirthYear(birthYear) < 18 || ageFromBirthYear(birthYear) > 60) {
      return res.status(400).json({ error: 'Bạn phải đủ 18 tuổi trở lên để sử dụng.' });
    }
    if (!['female', 'male', 'other'].includes(gender)) {
      return res.status(400).json({ error: 'Giới tính không hợp lệ.' });
    }
    if (!['female', 'male', 'everyone'].includes(lookingFor)) {
      return res.status(400).json({ error: 'Lựa chọn tìm kiếm không hợp lệ.' });
    }
    if (!FACULTIES.includes(faculty)) {
      return res.status(400).json({ error: 'Khoa/ngành không hợp lệ.' });
    }
    if (!Number.isInteger(cohort) || cohort < thisYear - 10 || cohort > thisYear + 1) {
      return res.status(400).json({ error: 'Năm nhập học (khóa) không hợp lệ.' });
    }

    db.prepare(
      `UPDATE users SET display_name = ?, birth_year = ?, gender = ?, looking_for = ?,
         faculty = ?, cohort = ?, bio = ?, interests = ?, visible = ?,
         profile_complete = 1, updated_at = ?
       WHERE id = ?`
    ).run(
      displayName, birthYear, gender, lookingFor, faculty, cohort, bio,
      JSON.stringify(interests), visible ? 1 : 0, Date.now(), req.user.id
    );
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ ok: true, user: { ...publicProfile(user), email: user.email } });
  });

  const MIME_TO_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
  const upload = multer({
    storage: multer.diskStorage({
      destination: config.uploadDir,
      filename: (req, file, cb) => {
        cb(null, crypto.randomBytes(16).toString('hex') + (MIME_TO_EXT[file.mimetype] || '.bin'));
      },
    }),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
      if (MIME_TO_EXT[file.mimetype]) cb(null, true);
      else cb(new Error('Chỉ chấp nhận ảnh JPG, PNG hoặc WebP.'));
    },
  });

  app.post('/api/profile/photo', requireAuth, (req, res) => {
    upload.single('photo')(req, res, (err) => {
      if (err) {
        const message =
          err.code === 'LIMIT_FILE_SIZE' ? 'Ảnh tối đa 5MB.' : err.message || 'Tải ảnh thất bại.';
        return res.status(400).json({ error: message });
      }
      if (!req.file) return res.status(400).json({ error: 'Chưa chọn ảnh.' });

      const old = req.user.photo_path;
      db.prepare('UPDATE users SET photo_path = ?, updated_at = ? WHERE id = ?').run(
        req.file.filename, Date.now(), req.user.id
      );
      if (old && old !== req.file.filename) {
        fs.unlink(path.join(config.uploadDir, path.basename(old)), () => {});
      }
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      res.json({ ok: true, user: { ...publicProfile(user), email: user.email } });
    });
  });

  app.delete('/api/profile/photo', requireAuth, (req, res) => {
    const old = req.user.photo_path;
    db.prepare('UPDATE users SET photo_path = NULL, updated_at = ? WHERE id = ?').run(
      Date.now(), req.user.id
    );
    if (old) fs.unlink(path.join(config.uploadDir, path.basename(old)), () => {});
    res.json({ ok: true });
  });

  // ---------- discovery & swipe ----------
  app.get('/api/discover', requireAuth, (req, res) => {
    if (req.user.profile_complete !== 1) {
      return res.status(400).json({ error: 'Hãy hoàn thiện hồ sơ trước khi khám phá.' });
    }
    const faculty = cleanString(req.query.faculty, 100);
    const cohort = Number(req.query.cohort);

    const conditions = [
      'u.id != ?',
      'u.profile_complete = 1',
      'u.visible = 1',
      'u.banned = 0',
      'NOT EXISTS (SELECT 1 FROM swipes s WHERE s.swiper_id = ? AND s.target_id = u.id)',
      `NOT EXISTS (SELECT 1 FROM blocks b
                   WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
                      OR (b.blocker_id = u.id AND b.blocked_id = ?))`,
      // Tôn trọng lựa chọn của cả hai phía.
      "(? = 'everyone' OR u.gender = ?)",
      "(u.looking_for = 'everyone' OR u.looking_for = ?)",
    ];
    const params = [
      req.user.id, req.user.id, req.user.id, req.user.id,
      req.user.looking_for, req.user.looking_for, req.user.gender,
    ];
    if (faculty && FACULTIES.includes(faculty)) {
      conditions.push('u.faculty = ?');
      params.push(faculty);
    }
    if (Number.isInteger(cohort) && cohort > 0) {
      conditions.push('u.cohort = ?');
      params.push(cohort);
    }

    const rows = db
      .prepare(
        `SELECT u.* FROM users u WHERE ${conditions.join(' AND ')}
         ORDER BY u.updated_at DESC LIMIT 50`
      )
      .all(...params);
    res.json({ profiles: rows.map(publicProfile) });
  });

  app.post('/api/swipe', requireAuth, (req, res) => {
    const targetId = Number(req.body?.targetId);
    const action = cleanString(req.body?.action, 20);
    if (!Number.isInteger(targetId) || targetId === req.user.id) {
      return res.status(400).json({ error: 'Hồ sơ không hợp lệ.' });
    }
    if (!['like', 'pass', 'superlike'].includes(action)) {
      return res.status(400).json({ error: 'Hành động không hợp lệ.' });
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
    if (!target || target.banned === 1 || target.profile_complete !== 1) {
      return res.status(404).json({ error: 'Không tìm thấy hồ sơ.' });
    }
    if (isBlockedEitherWay(req.user.id, targetId)) {
      return res.status(403).json({ error: 'Không thể tương tác với hồ sơ này.' });
    }

    db.prepare(
      `INSERT INTO swipes (swiper_id, target_id, action, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(swiper_id, target_id) DO UPDATE SET action = excluded.action, created_at = excluded.created_at`
    ).run(req.user.id, targetId, action, Date.now());

    let matched = false;
    let matchId = null;
    if (action === 'like' || action === 'superlike') {
      const reciprocal = db
        .prepare(
          `SELECT action FROM swipes WHERE swiper_id = ? AND target_id = ?
           AND action IN ('like','superlike')`
        )
        .get(targetId, req.user.id);
      if (reciprocal) {
        const [u1, u2] = [Math.min(req.user.id, targetId), Math.max(req.user.id, targetId)];
        db.prepare(
          `INSERT INTO matches (user1_id, user2_id, active, created_at) VALUES (?, ?, 1, ?)
           ON CONFLICT(user1_id, user2_id) DO UPDATE SET active = 1`
        ).run(u1, u2, Date.now());
        const match = db
          .prepare('SELECT id FROM matches WHERE user1_id = ? AND user2_id = ?')
          .get(u1, u2);
        matched = true;
        matchId = match.id;
      }
    }
    res.json({ ok: true, matched, matchId });
  });

  // ---------- matches & chat ----------
  app.get('/api/matches', requireAuth, (req, res) => {
    const rows = db
      .prepare(
        `SELECT m.id AS match_id, m.created_at AS matched_at, u.*
         FROM matches m
         JOIN users u ON u.id = CASE WHEN m.user1_id = ? THEN m.user2_id ELSE m.user1_id END
         WHERE m.active = 1 AND (m.user1_id = ? OR m.user2_id = ?) AND u.banned = 0
         ORDER BY m.created_at DESC`
      )
      .all(req.user.id, req.user.id, req.user.id);

    const matches = rows.map((row) => {
      const last = db
        .prepare('SELECT body, created_at, sender_id FROM messages WHERE match_id = ? ORDER BY id DESC LIMIT 1')
        .get(row.match_id);
      const unread = db
        .prepare(
          'SELECT COUNT(*) AS c FROM messages WHERE match_id = ? AND sender_id != ? AND read_at IS NULL'
        )
        .get(row.match_id, req.user.id).c;
      return {
        matchId: row.match_id,
        matchedAt: row.matched_at,
        profile: publicProfile(row),
        lastMessage: last ? { body: last.body, createdAt: last.created_at, mine: last.sender_id === req.user.id } : null,
        unread,
      };
    });
    res.json({ matches });
  });

  app.get('/api/matches/:id/messages', requireAuth, (req, res) => {
    const match = getMatchForUser(Number(req.params.id), req.user.id);
    if (!match) return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
    const otherId = match.user1_id === req.user.id ? match.user2_id : match.user1_id;
    if (isBlockedEitherWay(req.user.id, otherId)) {
      return res.status(403).json({ error: 'Cuộc trò chuyện đã bị chặn.' });
    }
    const afterId = Number(req.query.afterId) || 0;
    const rows = db
      .prepare(
        `SELECT id, sender_id, body, created_at FROM messages
         WHERE match_id = ? AND id > ? ORDER BY id ASC LIMIT 200`
      )
      .all(match.id, afterId);
    db.prepare(
      'UPDATE messages SET read_at = ? WHERE match_id = ? AND sender_id != ? AND read_at IS NULL'
    ).run(Date.now(), match.id, req.user.id);
    res.json({
      messages: rows.map((m) => ({
        id: m.id,
        body: m.body,
        createdAt: m.created_at,
        mine: m.sender_id === req.user.id,
      })),
    });
  });

  app.post('/api/matches/:id/messages', requireAuth, (req, res) => {
    const match = getMatchForUser(Number(req.params.id), req.user.id);
    if (!match) return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
    const otherId = match.user1_id === req.user.id ? match.user2_id : match.user1_id;
    if (isBlockedEitherWay(req.user.id, otherId)) {
      return res.status(403).json({ error: 'Cuộc trò chuyện đã bị chặn.' });
    }
    const body = cleanString(req.body?.body, 2000);
    if (!body) return res.status(400).json({ error: 'Tin nhắn trống.' });
    const info = db
      .prepare('INSERT INTO messages (match_id, sender_id, body, created_at) VALUES (?, ?, ?, ?)')
      .run(match.id, req.user.id, body, Date.now());
    res.status(201).json({
      message: { id: Number(info.lastInsertRowid), body, createdAt: Date.now(), mine: true },
    });
  });

  app.post('/api/matches/:id/unmatch', requireAuth, (req, res) => {
    const match = getMatchForUser(Number(req.params.id), req.user.id);
    if (!match) return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
    db.prepare('UPDATE matches SET active = 0 WHERE id = ?').run(match.id);
    res.json({ ok: true });
  });

  // ---------- safety ----------
  app.post('/api/block', requireAuth, (req, res) => {
    const userId = Number(req.body?.userId);
    if (!Number.isInteger(userId) || userId === req.user.id) {
      return res.status(400).json({ error: 'Người dùng không hợp lệ.' });
    }
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!target) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
    db.prepare(
      'INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)'
    ).run(req.user.id, userId, Date.now());
    const [u1, u2] = [Math.min(req.user.id, userId), Math.max(req.user.id, userId)];
    db.prepare('UPDATE matches SET active = 0 WHERE user1_id = ? AND user2_id = ?').run(u1, u2);
    res.json({ ok: true });
  });

  app.post('/api/report', requireAuth, (req, res) => {
    const userId = Number(req.body?.userId);
    const reason = cleanString(req.body?.reason, 100);
    const details = cleanString(req.body?.details, 1000);
    if (!Number.isInteger(userId) || userId === req.user.id) {
      return res.status(400).json({ error: 'Người dùng không hợp lệ.' });
    }
    if (!REPORT_REASONS.includes(reason)) {
      return res.status(400).json({ error: 'Lý do báo cáo không hợp lệ.' });
    }
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!target) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
    db.prepare(
      `INSERT INTO reports (reporter_id, reported_id, reason, details, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(req.user.id, userId, reason, details, Date.now());
    res.status(201).json({ ok: true, message: 'Đã gửi báo cáo. Cảm ơn bạn đã giúp cộng đồng an toàn hơn.' });
  });

  // ---------- admin ----------
  app.get('/api/admin/reports', requireAdmin, (req, res) => {
    const rows = db
      .prepare(
        `SELECT r.id, r.reason, r.details, r.status, r.created_at,
                reporter.email AS reporter_email, reporter.display_name AS reporter_name,
                reported.id AS reported_id, reported.email AS reported_email,
                reported.display_name AS reported_name, reported.banned AS reported_banned
         FROM reports r
         JOIN users reporter ON reporter.id = r.reporter_id
         JOIN users reported ON reported.id = r.reported_id
         ORDER BY r.created_at DESC LIMIT 200`
      )
      .all();
    res.json({
      reports: rows.map((r) => ({
        id: r.id,
        reason: r.reason,
        details: r.details,
        status: r.status,
        createdAt: r.created_at,
        reporter: { email: r.reporter_email, displayName: r.reporter_name },
        reported: {
          id: r.reported_id,
          email: r.reported_email,
          displayName: r.reported_name,
          banned: r.reported_banned === 1,
        },
      })),
    });
  });

  app.get('/api/admin/users', requireAdmin, (req, res) => {
    const bannedOnly = req.query.banned === '1';
    const rows = db
      .prepare(
        `SELECT id, email, display_name, faculty, cohort, banned, profile_complete, created_at
         FROM users ${bannedOnly ? 'WHERE banned = 1' : ''} ORDER BY created_at DESC LIMIT 200`
      )
      .all();
    res.json({
      users: rows.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.display_name,
        faculty: u.faculty,
        cohort: u.cohort,
        banned: u.banned === 1,
        profileComplete: u.profile_complete === 1,
        createdAt: u.created_at,
      })),
    });
  });

  app.post('/api/admin/users/:id/ban', requireAdmin, (req, res) => {
    const userId = Number(req.params.id);
    const banned = req.body?.banned !== false;
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
    db.prepare('UPDATE users SET banned = ?, updated_at = ? WHERE id = ?').run(
      banned ? 1 : 0, Date.now(), userId
    );
    if (banned) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    res.json({ ok: true, userId, banned });
  });

  app.post('/api/admin/reports/:id/status', requireAdmin, (req, res) => {
    const status = cleanString(req.body?.status, 20);
    if (!['open', 'reviewed', 'dismissed'].includes(status)) {
      return res.status(400).json({ error: 'Trạng thái không hợp lệ.' });
    }
    const info = db.prepare('UPDATE reports SET status = ? WHERE id = ?').run(status, Number(req.params.id));
    if (info.changes === 0) return res.status(404).json({ error: 'Không tìm thấy báo cáo.' });
    res.json({ ok: true });
  });

  // ---------- static ----------
  app.use(
    '/uploads',
    express.static(config.uploadDir, {
      index: false,
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    })
  );
  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Đã có lỗi xảy ra. Vui lòng thử lại sau.' });
  });

  return { app, db, config };
}

module.exports = { createApp, FACULTIES, REPORT_REASONS };
