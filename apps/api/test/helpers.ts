import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { hashPassword } from '../src/lib/password.js';
import { signAccessToken } from '../src/lib/tokens.js';
import type { Role } from '../src/types.js';

export const app = createApp();
export const api = () => request(app);

export const PASSWORD = 'Passw0rd!';

export interface TestUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  token: string;
}

export async function resetDb() {
  await pool.query(
    `TRUNCATE users, refresh_tokens, tickets, ticket_comments, ticket_attachments, ticket_events, notifications RESTART IDENTITY CASCADE`,
  );
  await pool.query(`ALTER SEQUENCE ticket_number_seq RESTART WITH 1001`);
}

let counter = 0;
export async function createUser(role: Role, name = `${role[0]!.toUpperCase()}${role.slice(1)} ${++counter}`): Promise<TestUser> {
  const email = `${role}${counter}.${Date.now()}@test.dev`;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [name, email, await hashPassword(PASSWORD), role],
  );
  const id = rows[0]!.id;
  return { id, name, email, role, token: signAccessToken({ id, name, email, role }) };
}

/** Signed-in users of every role, created fresh. */
export async function team() {
  return {
    admin: await createUser('admin'),
    manager: await createUser('manager'),
    agent: await createUser('agent'),
    otherAgent: await createUser('agent'),
    customer: await createUser('customer'),
    otherCustomer: await createUser('customer'),
  };
}

export const bearer = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

export async function raiseTicket(
  user: TestUser,
  body: { title?: string; description?: string; category?: string; priority?: string } = {},
) {
  const res = await api()
    .post('/api/tickets')
    .set(bearer(user))
    .send({
      title: 'Laptop screen flickers',
      description: 'The laptop screen flickers every few minutes when on battery.',
      ...body,
    });
  if (res.status !== 201) throw new Error(`raiseTicket failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.ticket as { id: string; code: string; status: string; category: string; priority: string; slaDueAt: string };
}

export const act = (user: TestUser, ticketId: string, action: string, note?: string) =>
  api().post(`/api/tickets/${ticketId}/transitions`).set(bearer(user)).send({ action, note });

export async function notificationsOf(userId: string) {
  const { rows } = await pool.query<{ type: string; title: string; ticket_id: string }>(
    `SELECT type, title, ticket_id FROM notifications WHERE user_id = $1 ORDER BY created_at`,
    [userId],
  );
  return rows;
}
