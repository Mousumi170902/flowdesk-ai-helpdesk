import { randomUUID } from 'node:crypto';
import { config } from '../../config.js';
import { queryOne, withTransaction, type Queryable } from '../../db/pool.js';
import { conflict, forbidden, unauthorized } from '../../lib/errors.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../../lib/password.js';
import { hashToken, newRefreshToken, signAccessToken } from '../../lib/tokens.js';
import type { AuthUser, Role } from '../../types.js';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
}

export const USER_COLUMNS = `id, name, email, role, is_active AS "isActive", created_at AS "createdAt"`;

export interface Session {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const toAuthUser = (u: PublicUser): AuthUser => ({ id: u.id, name: u.name, email: u.email, role: u.role });

async function startSession(db: Queryable, user: PublicUser, userAgent?: string, familyId: string = randomUUID()): Promise<Session> {
  const refreshToken = newRefreshToken();
  const refreshExpiresAt = new Date(Date.now() + config.REFRESH_TOKEN_DAYS * 86_400_000);
  await db.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent)
     VALUES ($1, $2, $3, $4, $5)`,
    [user.id, familyId, hashToken(refreshToken), refreshExpiresAt, userAgent?.slice(0, 300) ?? null],
  );
  return { user, accessToken: signAccessToken(toAuthUser(user)), refreshToken, refreshExpiresAt };
}

export async function register(input: { name: string; email: string; password: string }, userAgent?: string) {
  const passwordHash = await hashPassword(input.password);
  return withTransaction(async (db) => {
    const user = await queryOne<PublicUser>(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'customer')
       ON CONFLICT ((lower(email))) DO NOTHING
       RETURNING ${USER_COLUMNS}`,
      [input.name, input.email, passwordHash],
      db,
    );
    if (!user) throw conflict('An account with this email already exists');
    return startSession(db, user, userAgent);
  });
}

export async function login(email: string, password: string, userAgent?: string) {
  const row = await queryOne<PublicUser & { passwordHash: string }>(
    `SELECT ${USER_COLUMNS}, password_hash AS "passwordHash" FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
  if (!row) {
    await burnPasswordCheck(password);
    throw unauthorized('Incorrect email or password');
  }
  if (!(await verifyPassword(password, row.passwordHash))) throw unauthorized('Incorrect email or password');
  if (!row.isActive) throw forbidden('This account has been deactivated');

  const { passwordHash: _, ...user } = row;
  return withTransaction((db) => startSession(db, user, userAgent));
}

/**
 * Exchanges a refresh token for a new access token and a new refresh token
 * (rotation). Presenting a token that was already rotated means it was copied,
 * so every session descended from the same login is revoked.
 */
export async function refresh(token: string, userAgent?: string): Promise<Session> {
  const outcome = await withTransaction(async (db) => {
    const row = await queryOne<{ id: string; userId: string; familyId: string; expired: boolean; revoked: boolean }>(
      `SELECT id, user_id AS "userId", family_id AS "familyId",
              expires_at <= now() AS expired, revoked_at IS NOT NULL AS revoked
       FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
      [hashToken(token)],
      db,
    );
    if (!row || row.expired) return { kind: 'invalid' as const };
    if (row.revoked) {
      await db.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [
        row.familyId,
      ]);
      return { kind: 'reused' as const };
    }

    await db.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1`, [row.id]);
    const user = await queryOne<PublicUser>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [row.userId], db);
    if (!user?.isActive) return { kind: 'invalid' as const };
    return { kind: 'ok' as const, session: await startSession(db, user, userAgent, row.familyId) };
  });

  // Throw only after the transaction committed, so the family revocation sticks.
  if (outcome.kind === 'reused') throw unauthorized('Session was revoked, please sign in again');
  if (outcome.kind === 'invalid') throw unauthorized('Session expired, please sign in again');
  return outcome.session;
}

/** Ends the session family that `token` belongs to. Unknown tokens are ignored. */
export async function logout(token: string) {
  await queryOne(
    `UPDATE refresh_tokens SET revoked_at = now()
     WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL`,
    [hashToken(token)],
  );
}

export async function revokeAllSessions(db: Queryable, userId: string) {
  await db.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
}

export async function getUser(id: string) {
  return queryOne<PublicUser>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
}
