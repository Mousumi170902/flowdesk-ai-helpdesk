import type pg from 'pg';
import { withTransaction } from '../db/pool.js';
import { hub } from '../realtime/hub.js';

/**
 * Collects realtime events while a transaction runs and sends them only after
 * it commits. Clients therefore never hear about a change that was rolled back,
 * and when they refetch on an event the data is already there.
 */
export class Outbox {
  private readonly pending: Array<{ rooms: string[]; event: string; data: unknown }> = [];

  emit(rooms: string[], event: string, data: unknown) {
    this.pending.push({ rooms, event, data });
  }

  flush() {
    for (const { rooms, event, data } of this.pending.splice(0)) hub.emit(rooms, event, data);
  }
}

export async function withOutbox<T>(fn: (db: pg.PoolClient, outbox: Outbox) => Promise<T>): Promise<T> {
  const outbox = new Outbox();
  const result = await withTransaction((db) => fn(db, outbox));
  outbox.flush();
  return result;
}
