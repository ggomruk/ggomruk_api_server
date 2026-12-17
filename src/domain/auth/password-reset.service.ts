import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Model } from 'mongoose';
import { createHash, randomBytes } from 'crypto';
import { UserService } from 'src/domain/user/user.service';
import { MailService } from 'src/common/mail/mail.service';
import { PasswordReset } from './password-reset.schema';

const RESET_TTL_MINUTES = 30;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    @InjectModel(PasswordReset.name)
    private readonly resetModel: Model<PasswordReset>,
    private readonly userService: UserService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Emails a reset link if the address belongs to an account with a
   * password. Says nothing either way, so the endpoint can't be used to
   * find out which emails are registered.
   */
  async requestReset(rawEmail: string): Promise<void> {
    const email = rawEmail.trim().toLowerCase();
    const user = await this.userService.findUserByEmail(email);
    if (!user || !(await this.userService.hasLocalPassword(String(user._id))))
      return;

    const token = randomBytes(32).toString('hex');
    await this.resetModel.create({
      user: user._id,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
    });

    const link = `${this.config.get<string>('app.clientUrl')}/reset-password?token=${token}`;
    await this.mail.send({
      to: user.email,
      subject: 'Reset your Stratyix password',
      html:
        `<p>Hi ${escapeHtml(user.username)},</p>` +
        `<p>Someone asked to reset the password for your Stratyix account. ` +
        `To choose a new one, open this link within ${RESET_TTL_MINUTES} minutes:</p>` +
        `<p><a href="${link}">${link}</a></p>` +
        `<p>If it wasn't you, ignore this email. Your password stays the same.</p>`,
    });
    this.logger.log(`Password reset requested for user ${user._id}`);
  }

  /** Sets a new password from a valid link, then voids every link for that user. */
  async resetPassword(token: string, password: string): Promise<void> {
    const reset = await this.resetModel
      .findOne({ tokenHash: sha256(token), expiresAt: { $gt: new Date() } })
      .exec();
    if (!reset) {
      throw new BadRequestException(
        'This reset link is invalid or has expired.',
      );
    }
    await this.userService.setLocalPassword(String(reset.user), password);
    await this.resetModel.deleteMany({ user: reset.user }).exec();
    this.logger.log(`Password reset completed for user ${reset.user}`);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
