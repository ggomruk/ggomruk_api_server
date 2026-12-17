import { MailService } from './mail.service';

describe('MailService', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  const make = (vals: Record<string, string | undefined>) =>
    new MailService({ get: (k: string) => vals[k] } as any);

  it('skips sending when no Resend key is set', async () => {
    global.fetch = jest.fn() as any;
    const ok = await make({}).send({ to: 'a@b.com', subject: 's', html: 'h' });
    expect(ok).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('posts to Resend with the key and sender', async () => {
    global.fetch = jest.fn(async () => ({ ok: true })) as any;
    const ok = await make({
      'mail.resendApiKey': 're_x',
      'mail.from': 'Stratyix <no-reply@stratyix.com>',
    }).send({ to: 'a@b.com', subject: 'Hi', html: '<p>h</p>' });
    expect(ok).toBe(true);
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.Authorization).toBe('Bearer re_x');
    expect(JSON.parse(init.body)).toEqual({
      from: 'Stratyix <no-reply@stratyix.com>',
      to: ['a@b.com'],
      subject: 'Hi',
      html: '<p>h</p>',
    });
  });

  it('returns false when Resend rejects the request', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 422,
      text: async () => 'bad',
    })) as any;
    const ok = await make({
      'mail.resendApiKey': 're_x',
      'mail.from': 'f',
    }).send({ to: 'a@b.com', subject: 's', html: 'h' });
    expect(ok).toBe(false);
  });
});
