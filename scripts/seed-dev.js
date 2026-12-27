'use strict';

/**
 * Seed dữ liệu GIẢ LẬP chỉ để chạy thử ở máy local.
 * - Không bao giờ chạy tự động, không chạy ở production.
 * - Các hồ sơ dưới đây là nhân vật hư cấu, không phải người thật.
 * Cách dùng:  node scripts/seed-dev.js --yes
 * Xóa dữ liệu seed: xóa file database local rồi chạy lại server.
 */

if (process.env.NODE_ENV === 'production') {
  console.error('Không seed dữ liệu giả ở production.');
  process.exit(1);
}
if (!process.argv.includes('--yes')) {
  console.error('Thêm cờ --yes nếu bạn chắc chắn muốn tạo hồ sơ giả lập trong database local.');
  process.exit(1);
}

const { openDb } = require('../src/db');
const { FACULTIES } = require('../src/app');

const dbPath = process.env.DATABASE_PATH || './data/hanu-dating.db';
const db = openDb(dbPath);
const now = Date.now();
const thisYear = new Date().getFullYear();

const fictional = [
  ['seed.linh@hanu.edu.vn', 'Linh (mẫu)', thisYear - 21, 'female', 'everyone', FACULTIES[0], thisYear - 2, 'Hồ sơ giả lập để test giao diện.', ['Cà phê', 'K-pop']],
  ['seed.minh@hanu.edu.vn', 'Minh (mẫu)', thisYear - 22, 'male', 'everyone', FACULTIES[10], thisYear - 3, 'Nhân vật hư cấu, không phải người thật.', ['Code', 'Bóng đá']],
  ['seed.hana@hanu.edu.vn', 'Hana (mẫu)', thisYear - 20, 'female', 'everyone', FACULTIES[2], thisYear - 1, 'Dữ liệu seed cho môi trường dev.', ['Anime', 'Chụp ảnh']],
  ['seed.tuan@hanu.edu.vn', 'Tuấn (mẫu)', thisYear - 21, 'male', 'everyone', FACULTIES[11], thisYear - 2, 'Chỉ dùng để kiểm thử tính năng quẹt thẻ.', ['Du lịch', 'Nấu ăn']],
];

const insert = db.prepare(
  `INSERT INTO users (email, display_name, birth_year, gender, looking_for, faculty, cohort,
     bio, interests, visible, profile_complete, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
   ON CONFLICT(email) DO NOTHING`
);

let created = 0;
for (const [email, name, birthYear, gender, lookingFor, faculty, cohort, bio, interests] of fictional) {
  const info = insert.run(email, name, birthYear, gender, lookingFor, faculty, cohort, bio,
    JSON.stringify(interests), now, now);
  created += info.changes;
}
console.log(`Đã tạo ${created} hồ sơ giả lập trong ${dbPath}.`);
console.log('Lưu ý: đây là nhân vật hư cấu cho dev — xóa database local trước khi dùng thật.');
