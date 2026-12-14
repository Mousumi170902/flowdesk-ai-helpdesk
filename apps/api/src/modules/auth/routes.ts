import { Router, type CookieOptions, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { forbidden, notFound, parse, unauthorized } from '../../lib/errors.js';
import { Email, PersonName, Password } from '../../lib/schemas.js';
import { authenticate, currentUser } from '../../middleware/auth.js';
import { authLimiter } from '../../middleware/rate-limit.js';
import * as auth from './service.js';

export const REFRESH_COOKIE = 'fd_rt';
/** Requests that use the refresh cookie must carry this header. Browsers only
 * let same-origin code (or origins our CORS policy allows) set custom headers,
 * so a cross-site form post cannot refresh or end a session. */
export const CSRF_HEADER = 'x-flowdesk-client';

export const RegisterBody = z
  .object({ name: PersonName, email: Email, password: Password })
  .meta({ id: 'RegisterRequest' });
export const LoginBody = z
  .object({ email: Email, password: z.string().min(1).max(200) })
  .meta({ id: 'LoginRequest' });

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: config.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api/auth',
});

function sendSession(res: Response, session: auth.Session, status = 200) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions(), expires: session.refreshExpiresAt });
  res.status(status).json({ user: session.user, accessToken: session.accessToken });
}

function refreshTokenFrom(req: Request): string {
  if (!req.get(CSRF_HEADER)) throw forbidden(`Missing ${CSRF_HEADER} header`);
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof token !== 'string' || !token) throw unauthorized('No session');
  return token;
}

export const authRouter = Router();

authRouter.post('/register', authLimiter, async (req, res) => {
  const body = parse(RegisterBody, req.body);
  sendSession(res, await auth.register(body, req.get('user-agent')), 201);
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const { email, password } = parse(LoginBody, req.body);
  sendSession(res, await auth.login(email, password, req.get('user-agent')));
});

authRouter.post('/refresh', async (req, res) => {
  const token = refreshTokenFrom(req);
  try {
    sendSession(res, await auth.refresh(token, req.get('user-agent')));
  } catch (error) {
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
    throw error;
  }
});

authRouter.post('/logout', async (req, res) => {
  if (!req.get(CSRF_HEADER)) throw forbidden(`Missing ${CSRF_HEADER} header`);
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof token === 'string' && token) await auth.logout(token);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
});

authRouter.get('/me', authenticate, async (req, res) => {
  const user = await auth.getUser(currentUser(req).id);
  if (!user) throw notFound('User');
  res.json({ user });
});
