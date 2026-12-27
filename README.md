# HanU Dating — Web hẹn hò sinh viên Đại học Hà Nội

Web hẹn hò dành riêng cho sinh viên Trường Đại học Hà Nội (HanU), theo mô hình
cổng xác thực email trường của crushsv.app và luồng quẹt thẻ / match / nhắn tin
của Facebook Dating.

> **Lưu ý:** Đây là dự án do sinh viên phát triển, **không phải trang chính thức
> của Trường Đại học Hà Nội**. Giao diện đã ghi rõ điều này ở trang chủ và footer.

## Tính năng

- **Trang giới thiệu công khai** (tiếng Việt) với Điều khoản, Chính sách bảo mật
  và mẹo An toàn đọc được *trước khi* đăng nhập; xác nhận đủ 18 tuổi.
- **Đăng nhập không mật khẩu bằng OTP**: nhập email trường → mã 6 số gửi qua
  SMTP → xác thực. Mã được băm (hash kèm salt) khi lưu, hết hạn sau 10 phút,
  tối đa 5 lần nhập sai, có thời gian chờ gửi lại và giới hạn tần suất
  (rate limit theo IP + email). Phản hồi chung chung để tránh lộ thông tin
  tài khoản. Phiên đăng nhập bằng cookie `httpOnly`, `SameSite=Lax`, token
  phiên cũng lưu dạng hash trong database.
- **Chỉ email trường**: đuôi email cho phép cấu hình bằng
  `ALLOWED_EMAIL_DOMAINS` (mặc định `hanu.edu.vn`), kiểm tra ở server.
- **Hồ sơ hẹn hò**: tên hiển thị, năm sinh (chặn dưới 18 tuổi), giới tính,
  đối tượng muốn gặp, khoa/ngành HanU, khóa, giới thiệu, sở thích, ảnh đại diện
  (JPG/PNG/WebP, tối đa 5MB) hoặc avatar chữ cái, công tắc ẩn/tạm dừng hồ sơ.
  Email trường không bao giờ hiển thị cho người khác.
- **Khám phá kiểu Facebook Dating**: thẻ hồ sơ, Thích / Bỏ qua / Siêu thích
  (phím ← → cũng dùng được), lọc theo khoa và khóa, tôn trọng lựa chọn của cả
  hai phía, không hiện lại người đã quẹt, người đã chặn hoặc bị chặn.
- **Match 2 chiều mới nhắn tin được**: danh sách match, đếm tin chưa đọc,
  chat lưu trong database (làm mới bằng polling 3 giây), hủy match.
- **An toàn**: chặn (đóng chat và ẩn nhau cả hai phía), báo cáo kèm lý do từ
  thẻ hồ sơ và từ khung chat.
- **Quản trị**: trang `/admin.html` bảo vệ bằng `ADMIN_TOKEN` để xem báo cáo,
  khóa/mở khóa tài khoản (tài khoản bị khóa mất phiên, không nhận OTP, không
  xuất hiện trong Khám phá).
- **Bảo mật cơ bản**: SQL tham số hóa (parameterized) toàn bộ, escape nội dung
  người dùng khi hiển thị (chống XSS), helmet security headers + CSP, kiểm tra
  loại/dung lượng ảnh upload, thông báo lỗi chung chung.

## Kiến trúc

Một server duy nhất, dễ hiểu cho sinh viên CNTT:

```
hanu-dating/
├── server.js            # Điểm khởi động, đọc .env
├── src/
│   ├── app.js           # Toàn bộ API Express (auth, hồ sơ, swipe, match, chat, admin)
│   ├── db.js            # Schema SQLite (better-sqlite3)
│   └── mailer.js        # Gửi OTP qua SMTP bằng nodemailer
├── public/              # Frontend SPA vanilla JS/CSS, không cần build
│   ├── index.html       # Landing + ứng dụng
│   ├── app.js
│   ├── styles.css
│   ├── admin.html       # Trang kiểm duyệt
│   └── admin.js
├── scripts/seed-dev.js  # Hồ sơ giả lập CHỈ cho dev (không tự chạy)
├── test/app.test.js     # Test tự động (node --test, mailer stub)
├── .env.example         # Mẫu biến môi trường — copy thành .env
└── package.json
```

- **Backend:** Node.js ≥ 20 + Express 4
- **Database:** SQLite (file, qua better-sqlite3) — đường dẫn từ `DATABASE_PATH`
- **Email:** nodemailer qua SMTP cấu hình bằng biến môi trường
- **Upload ảnh:** multer, lưu ở `UPLOAD_DIR`, phục vụ qua `/uploads/...`

## Chạy ở máy local

```bash
cd hanu-dating
npm install
cp .env.example .env
```

Mở `.env`, ít nhất đặt:

```ini
ADMIN_TOKEN=<chuỗi ngẫu nhiên dài, ví dụ: openssl rand -hex 32>
# Chạy thử local chưa có SMTP: in mã OTP ra console thay vì gửi email
ALLOW_DEV_OTP_LOG=true
```

Chạy server:

```bash
npm start
# Mở http://localhost:3000
```

Đăng nhập thử bằng một email dạng `ten@hanu.edu.vn`, mã OTP sẽ in ra cửa sổ
terminal đang chạy server (chỉ khi `ALLOW_DEV_OTP_LOG=true` và không phải
production). Muốn có vài hồ sơ giả lập để test quẹt thẻ:

```bash
npm run seed:dev -- --yes
```

(Đây là nhân vật hư cấu ghi rõ "(mẫu)", chỉ dùng ở local; xóa thư mục `data/`
để làm sạch trước khi dùng thật.)

Chạy test tự động (dùng database trong bộ nhớ và mailer stub bắt mã OTP,
không gửi email thật):

```bash
npm test
```

## Biến môi trường

| Biến | Ý nghĩa | Mặc định |
| --- | --- | --- |
| `PORT` | Cổng chạy server | `3000` |
| `NODE_ENV` | `development` hoặc `production` (production bật cookie Secure + trust proxy) | `development` |
| `ALLOWED_EMAIL_DOMAINS` | Đuôi email sinh viên được phép, cách nhau bằng dấu phẩy | `hanu.edu.vn` |
| `DATABASE_PATH` | File SQLite | `./data/hanu-dating.db` |
| `UPLOAD_DIR` | Thư mục lưu ảnh | `./uploads` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | Máy chủ gửi mail | trống / `587` / `false` |
| `SMTP_USER` / `SMTP_PASS` | Tài khoản/API key SMTP | trống |
| `MAIL_FROM` | Địa chỉ người gửi hiển thị | lấy `SMTP_USER` |
| `ALLOW_DEV_OTP_LOG` | In OTP ra console khi chạy local (tuyệt đối tắt ở production) | `false` |
| `ADMIN_TOKEN` | Token vào trang quản trị (≥ 16 ký tự, càng dài càng tốt) | trống (admin bị khóa) |
| `SESSION_DAYS` | Số ngày phiên đăng nhập còn hiệu lực | `30` |

Không bao giờ commit file `.env` thật lên Git (đã có trong `.gitignore`).

## Cấu hình gửi email OTP (bắt buộc để dùng thật)

Mã OTP chỉ gửi được khi có tài khoản gửi mail. Hai lựa chọn phổ biến, có gói
miễn phí đủ cho quy mô sinh viên:

**Resend** (khuyên dùng): đăng ký tại resend.com, xác thực tên miền của bạn
(thêm bản ghi DNS SPF/DKIM theo hướng dẫn của Resend), tạo API key, rồi đặt:

```ini
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=resend
SMTP_PASS=<API key của Resend>
MAIL_FROM=HanU Dating <no-reply@tenmiencuaban.vn>
```

**Brevo**: đăng ký tại brevo.com, xác thực tên miền/người gửi, lấy thông tin
SMTP trong mục SMTP & API:

```ini
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<login Brevo cấp>
SMTP_PASS=<SMTP key>
MAIL_FROM=HanU Dating <no-reply@tenmiencuaban.vn>
```

Gmail cá nhân (cần bật xác thực 2 bước + App Password) chỉ nên dùng thử
nghiệm: giới hạn gửi thấp, dễ vào Spam và có thể bị Google khóa khi gửi nhiều.

## Test trên GitHub trước khi có hosting/tên miền

GitHub dùng để lưu code và test, **không** thay được hosting cho web này:
GitHub Pages chỉ chạy trang tĩnh, không chạy được backend Node.js, OTP,
database hay chat. Hai cách test đúng trên GitHub:

1. **GitHub Actions (tự động)**: repo đã có sẵn `.github/workflows/ci.yml`.
   Mỗi lần push code, GitHub tự chạy `npm ci` + `npm test` trên Node 20.
   Vào tab **Actions** của repo để xem kết quả xanh/đỏ.
2. **GitHub Codespaces (chạy thử web thật)**: repo đã có sẵn
   `.devcontainer/devcontainer.json`. Trên trang repo bấm **Code →
   Codespaces → Create codespace**, chờ cài xong rồi chạy trong terminal:
   đặt `ALLOW_DEV_OTP_LOG=true` và `ADMIN_TOKEN` trong file `.env`, chạy
   `npm start`, mở cổng 3000 được chuyển tiếp để xem web. Mã OTP khi test
   sẽ in ra console của Codespace. Lưu ý: dữ liệu trong Codespace chỉ để
   test, không phải dữ liệu người dùng thật, và Codespace có giới hạn giờ
   dùng miễn phí theo tài khoản.

Khi đã ổn trên GitHub mới chuyển sang hosting + tên miền ở mục dưới;
code không phải sửa lại, chỉ điền biến môi trường thật.

## Đưa lên mạng (go-live checklist)

Những thứ **Vinh cần tự chuẩn bị** — code không tự làm thay được:

1. **Xác nhận đuôi email sinh viên HanU**: mặc định đang là `@hanu.edu.vn`.
   Kiểm tra email trường của chính bạn; nếu là dạng khác (ví dụ
   `@sv.hanu.edu.vn`) thì sửa `ALLOWED_EMAIL_DOMAINS` cho đúng.
2. **Tên miền**: mua một domain (ví dụ qua Namecheap, Cloudflare Registrar,
   hoặc nhà đăng ký Việt Nam). Tránh dùng tên gây hiểu nhầm là trang chính
   thức của trường; giữ dòng ghi chú "dự án sinh viên" trên trang.
3. **Hosting**: cần nơi chạy Node.js liên tục và **ổ đĩa bền (persistent
   disk)** cho file SQLite + thư mục ảnh, nếu không dữ liệu mất khi restart.
   - VPS (ví dụ Hetzner, DigitalOcean, Vultr): cài Node 20+, chạy bằng
     `systemd` hoặc `pm2`, đặt Nginx/Caddy phía trước để có HTTPS.
   - Render / Railway: chọn gói có persistent volume, gắn volume vào thư mục
     chứa `DATABASE_PATH` và `UPLOAD_DIR`.
   - Nếu sau này đông người dùng: chuyển SQLite → PostgreSQL và ảnh → object
     storage (S3/R2) là bước nâng cấp tự nhiên.
4. **HTTPS bắt buộc**: cookie phiên ở production đặt `Secure`, nên phải có
   chứng chỉ TLS (Caddy tự cấp Let's Encrypt; Render/Railway có sẵn; Nginx
   dùng certbot).
5. **Tài khoản gửi mail**: Resend hoặc Brevo như mục trên, xác thực DNS
   (SPF/DKIM/DMARC) để OTP không vào Spam.
6. **Biến môi trường production**: `NODE_ENV=production`,
   `ALLOW_DEV_OTP_LOG=false`, `ADMIN_TOKEN` dài ngẫu nhiên, SMTP đầy đủ.
7. **Sao lưu**: backup định kỳ file SQLite + thư mục `uploads/` (ví dụ cron
   copy sang nơi khác mỗi ngày).
8. **Kiểm duyệt**: có người trực xem `/admin.html`, xử lý báo cáo nhanh,
   khóa tài khoản quấy rối/lừa đảo. Đây là trách nhiệm vận hành thật, không
   phải tính năng phụ.
9. **Pháp lý & nhà trường**: cân nhắc thông báo/đăng ký với nhà trường hoặc
   Hội Sinh viên nếu muốn quảng bá rộng trong trường; rà soát Điều khoản và
   Chính sách bảo mật cho khớp cách vận hành thực tế, có email liên hệ để
   người dùng yêu cầu xóa tài khoản/dữ liệu.

## Giới hạn hiện tại (biết trước để khỏi bất ngờ)

- Chat dùng polling 3 giây, chưa có WebSocket/realtime, chưa có thông báo đẩy.
- SQLite một server: hợp quy mô vài nghìn người dùng; đông hơn cần Postgres.
- Chưa có xác thực ảnh/khuôn mặt, chưa có tính năng "người đã thích bạn",
  chưa có xóa tài khoản tự động trong giao diện (admin xử lý thủ công).
- Chưa có trang quản trị đầy đủ (chỉ báo cáo + khóa/mở khóa).
- Việc gửi OTP phụ thuộc hoàn toàn vào SMTP bạn cấu hình; chưa cấu hình thì
  người dùng không nhận được mã.

## Bảo mật đã làm / cần giữ khi sửa code

- Không hardcode secret; mọi khóa nằm trong `.env`.
- Mọi truy vấn SQL đều dùng tham số (`?`), không nối chuỗi từ input.
- Nội dung người dùng luôn được escape ở frontend trước khi chèn vào HTML.
- OTP/token phiên chỉ lưu dạng hash; cookie `httpOnly` + `SameSite=Lax`
  (+ `Secure` ở production).
- Upload giới hạn ảnh JPG/PNG/WebP, 5MB, tên file ngẫu nhiên, phục vụ kèm
  header chống sniffing.
