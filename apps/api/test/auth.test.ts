import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { api, bearer, createUser, PASSWORD, resetDb } from './helpers.js';

const CSRF = { 'x-flowdesk-client': 'web' };

/** The refresh cookie as a `name=value` pair, from a response's Set-Cookie header. */
function refreshCookie(res: { headers: Record<string, unknown> }) {
  const cookies = ([] as string[]).concat((res.headers['set-cookie'] as string[] | undefined) ?? []);
  const cookie = cookies.find((c) => c.startsWith('fd_rt='));
  if (!cookie) throw new Error('no refresh cookie');
  return cookie.split(';')[0]!;
}

describe('auth', () => {
  beforeEach(resetDb);

  it('registers a requester and signs them in', async () => {
    const res = await api().post('/api/auth/register').send({ name: 'Asha Rao', email: 'Asha@Example.com', password: 'secret123' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ name: 'Asha Rao', email: 'asha@example.com', role: 'customer' });
    expect(res.body.user.passwordHash).toBeUndefined();
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(setCookie).toMatch(/Path=\/api\/auth/);

    const me = await api().get('/api/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('asha@example.com');
  });

  it('rejects weak passwords and duplicate emails', async () => {
    const weak = await api().post('/api/auth/register').send({ name: 'Asha', email: 'a@b.dev', password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');

    await api().post('/api/auth/register').send({ name: 'Asha', email: 'a@b.dev', password: 'secret123' });
    const dup = await api().post('/api/auth/register').send({ name: 'Asha', email: 'A@B.dev', password: 'secret123' });
    expect(dup.status).toBe(409);
  });

  it('never lets anyone register as staff', async () => {
    const res = await api().post('/api/auth/register').send({ name: 'Sneaky', email: 's@b.dev', password: 'secret123', role: 'admin' });
    expect(res.body.user.role).toBe('customer');
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const user = await createUser('agent');
    const wrong = await api().post('/api/auth/login').send({ email: user.email, password: 'wrong-pass1' });
    const unknown = await api().post('/api/auth/login').send({ email: 'nobody@x.dev', password: 'wrong-pass1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('rotates refresh tokens and revokes the whole session when an old one is replayed', async () => {
    const user = await createUser('customer');
    const login = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    const first = refreshCookie(login);

    const refreshed = await api().post('/api/auth/refresh').set(CSRF).set('Cookie', first);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.accessToken).toBeTruthy();
    const second = refreshCookie(refreshed);
    expect(second).not.toBe(first);

    // Replaying the first (already rotated) token looks like theft...
    const replay = await api().post('/api/auth/refresh').set(CSRF).set('Cookie', first);
    expect(replay.status).toBe(401);
    // ...so the legitimate newer token is revoked too.
    const afterReplay = await api().post('/api/auth/refresh').set(CSRF).set('Cookie', second);
    expect(afterReplay.status).toBe(401);
  });

  it('requires the CSRF header to use the refresh cookie', async () => {
    const user = await createUser('customer');
    const login = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    const res = await api().post('/api/auth/refresh').set('Cookie', refreshCookie(login));
    expect(res.status).toBe(403);
  });

  it('ends the session on logout', async () => {
    const user = await createUser('customer');
    const login = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    const cookie = refreshCookie(login);
    expect((await api().post('/api/auth/logout').set(CSRF).set('Cookie', cookie)).status).toBe(204);
    expect((await api().post('/api/auth/refresh').set(CSRF).set('Cookie', cookie)).status).toBe(401);
  });

  it('locks out deactivated users immediately', async () => {
    const admin = await createUser('admin');
    const user = await createUser('agent');
    const login = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });

    const res = await api().patch(`/api/users/${user.id}`).set(bearer(admin)).send({ isActive: false });
    expect(res.status).toBe(200);
    expect((await api().post('/api/auth/refresh').set(CSRF).set('Cookie', refreshCookie(login))).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(403);
  });

  it('stores refresh tokens only as hashes', async () => {
    const user = await createUser('customer');
    const login = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    const token = refreshCookie(login).split('=')[1]!;
    const { rows } = await pool.query('SELECT token_hash FROM refresh_tokens WHERE user_id = $1', [user.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).not.toContain(token);
  });

  it('rejects missing, malformed and tampered access tokens', async () => {
    const user = await createUser('customer');
    expect((await api().get('/api/auth/me')).status).toBe(401);
    expect((await api().get('/api/auth/me').set('Authorization', 'Bearer nonsense')).status).toBe(401);
    const [h, p, s] = user.token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p!, 'base64url').toString()), role: 'admin' })).toString('base64url');
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${h}.${forged}.${s}`)).status).toBe(401);
  });
});

describe('admin user management', () => {
  beforeEach(resetDb);

  it('is admin-only and protects the admin from locking themselves out', async () => {
    const admin = await createUser('admin');
    const manager = await createUser('manager');
    expect((await api().get('/api/users').set(bearer(manager))).status).toBe(403);

    const list = await api().get('/api/users?role=manager').set(bearer(admin));
    expect(list.status).toBe(200);
    expect(list.body.items.map((u: { id: string }) => u.id)).toEqual([manager.id]);

    const self = await api().patch(`/api/users/${admin.id}`).set(bearer(admin)).send({ role: 'agent' });
    expect(self.status).toBe(400);
  });

  it('creates staff accounts', async () => {
    const admin = await createUser('admin');
    const res = await api()
      .post('/api/users')
      .set(bearer(admin))
      .send({ name: 'New Agent', email: 'new.agent@x.dev', password: 'secret123', role: 'agent' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('agent');
  });
});
