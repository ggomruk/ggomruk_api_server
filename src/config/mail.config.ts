import { registerAs } from '@nestjs/config';

export default registerAs('mail', () => ({
  // Resend (https://resend.com). With no key, emails are skipped and logged.
  resendApiKey: process.env.RESEND_API_KEY,
  from: process.env.MAIL_FROM,
}));
