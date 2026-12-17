import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PasswordResetService } from './password-reset.service';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

describe('PasswordResetService', () => {
  const user = { _id: 'u1', email: 'a@b.com', username: 'alice' };
  let resets: any[];
  let resetModel: any;
  let userService: any;
  let mail: any;
  let service: PasswordResetService;

  beforeEach(() => {
    resets = [];
    resetModel = {
      create: jest.fn(async (doc) => {
        resets.push(doc);
        return doc;
      }),
      findOne: jest.fn((q) => ({
        exec: async () =>
          resets.find(
            (r) => r.tokenHash === q.tokenHash && r.expiresAt > q.expiresAt.$gt,
          ) ?? null,
      })),
      deleteMany: jest.fn((q) => ({
        exec: async () => {
          resets = resets.filter((r) => r.user !== q.user);
        },
      })),
    };
    userService = {
      findUserByEmail: jest.fn(async (email) =>
        email === user.email ? user : null,
      ),
      hasLocalPassword: jest.fn(async () => true),
      setLocalPassword: jest.fn(async () => undefined),
    };
    mail = { send: jest.fn(async () => true) };
    const config = {
      get: (k: string) => (k === 'app.clientUrl' ? 'https://x.com' : undefined),
    };
    service = new PasswordResetService(
      resetModel,
      userService,
      mail,
      config as any,
    );
  });

  const sentToken = () => {
    const html: string = mail.send.mock.calls[0][0].html;
    return /reset-password\?token=([a-f0-9]+)/.exec(html)![1];
  };

  it('does nothing for an unknown email', async () => {
    await service.requestReset('nobody@b.com');
    expect(mail.send).not.toHaveBeenCalled();
    expect(resets).toHaveLength(0);
  });

  it('does nothing for an account with no password (Google only)', async () => {
    userService.hasLocalPassword.mockResolvedValue(false);
    await service.requestReset(user.email);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('stores only the token hash and mails the raw token link', async () => {
    await service.requestReset(user.email);
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: user.email }),
    );
    const token = sentToken();
    expect(resets).toHaveLength(1);
    expect(resets[0].tokenHash).toBe(sha256(token));
    expect(JSON.stringify(resets[0])).not.toContain(token);
    expect(mail.send.mock.calls[0][0].html).toContain(
      'https://x.com/reset-password?token=',
    );
  });

  it('matches the email case-insensitively', async () => {
    await service.requestReset('  A@B.com ');
    expect(userService.findUserByEmail).toHaveBeenCalledWith('a@b.com');
    expect(mail.send).toHaveBeenCalled();
  });

  it('sets the new password and uses up the token', async () => {
    await service.requestReset(user.email);
    const token = sentToken();
    await service.resetPassword(token, 'NewPass1!');
    expect(userService.setLocalPassword).toHaveBeenCalledWith(
      'u1',
      'NewPass1!',
    );
    await expect(service.resetPassword(token, 'Other1!x')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejects an unknown token', async () => {
    await expect(
      service.resetPassword('deadbeef', 'NewPass1!'),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects an expired token', async () => {
    await service.requestReset(user.email);
    const token = sentToken();
    resets[0].expiresAt = new Date(Date.now() - 1000);
    await expect(service.resetPassword(token, 'NewPass1!')).rejects.toThrow(
      BadRequestException,
    );
    expect(userService.setLocalPassword).not.toHaveBeenCalled();
  });
});
