import { beforeEach, describe, expect, it } from 'vitest';
import { api, bearer, raiseTicket, resetDb, team } from './helpers.js';

describe('attachments', () => {
  let t: Awaited<ReturnType<typeof team>>;
  beforeEach(async () => {
    await resetDb();
    t = await team();
  });

  it('uploads a file and serves it back only to people who can see the ticket', async () => {
    const ticket = await raiseTicket(t.customer);
    const upload = await api()
      .post(`/api/tickets/${ticket.id}/attachments`)
      .set(bearer(t.customer))
      .attach('file', Buffer.from('error log line 1\n'), { filename: '../../etc/error.txt', contentType: 'text/plain' });
    expect(upload.status).toBe(201);
    expect(upload.body.attachment).toMatchObject({ name: 'error.txt', mimeType: 'text/plain', size: 17 });

    const download = await api().get(`/api/attachments/${upload.body.attachment.id}`).set(bearer(t.agent));
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(download.text).toBe('error log line 1\n');

    expect((await api().get(`/api/attachments/${upload.body.attachment.id}`).set(bearer(t.otherCustomer))).status).toBe(404);
  });

  it('refuses unsupported file types and uploads to other people’s tickets', async () => {
    const ticket = await raiseTicket(t.customer);
    const html = await api()
      .post(`/api/tickets/${ticket.id}/attachments`)
      .set(bearer(t.customer))
      .attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'x.html', contentType: 'text/html' });
    expect(html.status).toBe(415);

    const other = await api()
      .post(`/api/tickets/${ticket.id}/attachments`)
      .set(bearer(t.otherCustomer))
      .attach('file', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(other.status).toBe(404);
  });
});
