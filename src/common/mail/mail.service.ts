import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
}

/** Sends email through Resend's HTTP API. Never throws. */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  /** Returns true when Resend accepted the message. */
  async send(message: MailMessage): Promise<boolean> {
    const apiKey = this.config.get<string>('mail.resendApiKey');
    if (!apiKey) {
      this.logger.warn(
        `RESEND_API_KEY not set; email "${message.subject}" not sent`,
      );
      return false;
    }
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.config.get<string>('mail.from'),
          to: [message.to],
          subject: message.subject,
          html: message.html,
        }),
      });
      if (!res.ok) {
        this.logger.error(
          `Resend rejected email: ${res.status} ${await res.text()}`,
        );
        return false;
      }
      return true;
    } catch (error) {
      this.logger.error(`Email send failed: ${error.message}`);
      return false;
    }
  }
}
