import { createHmac, randomBytes } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { config } from '../config.js';
import { ROLES, type AuthUser, type Role } from '../types.js';
import { unauthorized } from './errors.js';

interface AccessPayload {
  sub: string;
  name: string;
  email: string;
  role: Role;
}

export function signAccessToken(user: AuthUser): string {
  const payload: AccessPayload = { sub: user.id, name: user.name, email: user.email, role: user.role };
  return jwt.sign(payload, config.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: config.ACCESS_TOKEN_TTL as SignOptions['expiresIn'],
    issuer: 'flowdesk',
  });
}

export function verifyAccessToken(token: string): AuthUser {
  let payload: AccessPayload;
  try {
    // Pin the algorithm so a token signed any other way is rejected.
    payload = jwt.verify(token, config.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: 'flowdesk' }) as AccessPayload;
  } catch {
    throw unauthorized('Invalid or expired access token');
  }
  if (!ROLES.includes(payload.role)) throw unauthorized('Invalid access token');
  return { id: payload.sub, name: payload.name, email: payload.email, role: payload.role };
}

/**
 * Refresh tokens are opaque random strings. The database keeps only a keyed
 * hash, so a leaked table cannot be replayed without the server secret.
 */
export const newRefreshToken = () => randomBytes(48).toString('base64url');
export const hashToken = (token: string) => createHmac('sha256', config.REFRESH_TOKEN_SECRET).update(token).digest('hex');
