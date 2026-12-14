import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { Server as IoServer } from 'socket.io';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hub } from '../src/realtime/hub.js';
import { attachSocketServer } from '../src/realtime/socket.js';
import { api, app, bearer, raiseTicket, resetDb, team, type TestUser } from './helpers.js';

describe('realtime', () => {
  let server: Server;
  let io: IoServer;
  let url: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    await resetDb();
    server = createServer(app);
    io = attachSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    url = `http://localhost:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    sockets.forEach((s) => s.close());
    hub.attach(null);
    await new Promise((resolve) => io.close(resolve));
  });

  const open = (user: TestUser) =>
    new Promise<Socket>((resolve, reject) => {
      const socket = connect(url, { auth: { token: user.token }, transports: ['websocket'], forceNew: true });
      sockets.push(socket);
      socket.on('connect', () => resolve(socket));
      socket.on('connect_error', reject);
    });

  const next = <T>(socket: Socket, event: string) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${event} event`)), 3000);
      socket.once(event, (data: T) => {
        clearTimeout(timer);
        resolve(data);
      });
    });

  it('refuses connections without a valid token', async () => {
    const socket = connect(url, { auth: { token: 'bad' }, transports: ['websocket'], forceNew: true });
    sockets.push(socket);
    const error = await new Promise<Error>((resolve) => socket.on('connect_error', resolve));
    expect(error.message).toBe('unauthorized');
  });

  it('pushes notifications and ticket changes to the right people only', async () => {
    const t = await team();
    const manager = await open(t.manager);
    const customer = await open(t.customer);
    const otherCustomer = await open(t.otherCustomer);
    const leaked: unknown[] = [];
    otherCustomer.on('ticket:changed', (e) => leaked.push(e));
    otherCustomer.on('notification:new', (e) => leaked.push(e));

    const approval = next<{ type: string; title: string }>(manager, 'notification:new');
    const staffChange = next<{ kind: string; status: string }>(manager, 'ticket:changed');
    const ticket = await raiseTicket(t.customer, { category: 'access', priority: 'medium' });

    expect(await approval).toMatchObject({ type: 'approval_requested', title: 'Approval needed' });
    expect(await staffChange).toMatchObject({ kind: 'created', status: 'pending_approval' });

    const decided = next<{ type: string }>(customer, 'notification:new');
    const changed = next<{ id: string; status: string }>(customer, 'ticket:changed');
    await api().post(`/api/tickets/${ticket.id}/transitions`).set(bearer(t.manager)).send({ action: 'approve' });
    expect(await decided).toMatchObject({ type: 'ticket_approve' });
    expect(await changed).toMatchObject({ id: ticket.id, status: 'approved' });

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(leaked).toEqual([]);
  });

  it('shares which staff are online', async () => {
    const agent = (await team()).agent;
    const observer = await open((await team()).manager);
    const update = new Promise<{ online: string[] }>((resolve) => {
      observer.on('presence:update', (p: { online: string[] }) => {
        if (p.online.includes(agent.id)) resolve(p);
      });
    });
    await open(agent);
    expect((await update).online).toContain(agent.id);
  });
});
