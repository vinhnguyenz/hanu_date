'use strict';

const nodemailer = require('nodemailer');

/**
 * Tạo mailer gửi mã OTP.
 *
 * - Nếu có SMTP_HOST/SMTP_USER/SMTP_PASS trong env: gửi email thật qua SMTP
 *   (dùng được với Resend, Brevo, Gmail App Password...).
 * - Nếu chưa cấu hình SMTP mà ALLOW_DEV_OTP_LOG=true (chỉ khi chạy local):
 *   in mã ra console của server để tự test.
 * - Nếu chưa cấu hình gì: ném lỗi để server ghi log; người dùng vẫn nhận
 *   phản hồi chung chung (không lộ thông tin cấu hình).
 *
 * Trong test, mailer được thay bằng stub bắt mã OTP (xem test/app.test.js).
 */
function createMailer(config) {
  const { smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass, mailFrom, allowDevOtpLog } = config;

  let transporter = null;
  if (smtpHost && smtpUser && smtpPass) {
    transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      auth: { user: smtpUser, pass: smtpPass },
    });
  }

  return {
    configured: Boolean(transporter),
    async sendOtp(email, code) {
      if (!transporter) {
        if (allowDevOtpLog) {
          // Chỉ chạy local. Không bao giờ bật ở production.
          console.log(`[DEV OTP] Mã xác thực cho ${email}: ${code}`);
          return;
        }
        throw new Error('SMTP chưa được cấu hình (thiếu SMTP_HOST/SMTP_USER/SMTP_PASS)');
      }
      await transporter.sendMail({
        from: mailFrom || smtpUser,
        to: email,
        subject: `${code} là mã xác thực HanU Dating của bạn`,
        text:
          `Chào bạn,\n\n` +
          `Mã xác thực đăng nhập HanU Dating của bạn là: ${code}\n` +
          `Mã có hiệu lực trong 10 phút. Không chia sẻ mã này cho bất kỳ ai.\n\n` +
          `Nếu bạn không yêu cầu mã này, hãy bỏ qua email.\n\n` +
          `— HanU Dating (dự án sinh viên, không phải trang chính thức của Trường Đại học Hà Nội)`,
        html:
          `<p>Chào bạn,</p>` +
          `<p>Mã xác thực đăng nhập <strong>HanU Dating</strong> của bạn là:</p>` +
          `<p style="font-size:28px;font-weight:bold;letter-spacing:4px">${code}</p>` +
          `<p>Mã có hiệu lực trong 10 phút. Không chia sẻ mã này cho bất kỳ ai.</p>` +
          `<p>Nếu bạn không yêu cầu mã này, hãy bỏ qua email.</p>` +
          `<p style="color:#666">— HanU Dating (dự án sinh viên, không phải trang chính thức của Trường Đại học Hà Nội)</p>`,
      });
    },
  };
}

module.exports = { createMailer };
