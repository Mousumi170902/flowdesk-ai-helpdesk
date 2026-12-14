import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound, parse } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { Email, IdParam, Pagination, Password, PersonName, RoleSchema } from '../../lib/schemas.js';
import { authenticate, authorize, currentUser } from '../../middleware/auth.js';
import { OPEN_STATUSES } from '../../types.js';
import { revokeAllSessions, USER_COLUMNS, type PublicUser } from '../auth/service.js';

export const CreateUserBody = z
  .object({ name: PersonName, email: Email, password: Password, role: RoleSchema })
  .meta({ id: 'CreateUserRequest' });

export const UpdateUserBody = z
  .object({ role: RoleSchema.optional(), isActive: z.boolean().optional(), name: PersonName.optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update')
  .meta({ id: 'UpdateUserRequest' });

const ListUsersQuery = Pagination.extend({
  q: z.string().trim().min(1).max(100).optional(),
  role: RoleSchema.optional(),
});

export const usersRouter = Router();
usersRouter.use(authenticate);

/** Staff who can take tickets, with their current open load, for the assign picker. */
usersRouter.get('/assignees', authorize('admin', 'manager', 'agent'), async (_req, res) => {
  const items = await query(
    `SELECT u.id, u.name, u.role, count(t.id) AS "openTickets"
     FROM users u
     LEFT JOIN tickets t ON t.assignee_id = u.id AND t.status = ANY($1::ticket_status[])
     WHERE u.is_active AND u.role IN ('agent', 'manager')
     GROUP BY u.id ORDER BY u.role DESC, u.name`,
    [OPEN_STATUSES],
  );
  res.json({ items });
});

usersRouter.get('/', authorize('admin'), async (req, res) => {
  const { page, pageSize, q, role } = parse(ListUsersQuery, req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q) where.push(`(name ILIKE $${params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`)} OR email ILIKE $${params.length})`);
  if (role) where.push(`role = $${params.push(role)}`);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [items, total] = await Promise.all([
    query<PublicUser>(
      `SELECT ${USER_COLUMNS} FROM users ${whereSql} ORDER BY created_at DESC, id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    queryOne<{ count: number }>(`SELECT count(*) FROM users ${whereSql}`, params),
  ]);
  res.json({ items, total: total?.count ?? 0, page, pageSize });
});

usersRouter.post('/', authorize('admin'), async (req, res) => {
  const body = parse(CreateUserBody, req.body);
  const user = await queryOne<PublicUser>(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4)
     ON CONFLICT ((lower(email))) DO NOTHING RETURNING ${USER_COLUMNS}`,
    [body.name, body.email, await hashPassword(body.password), body.role],
  );
  if (!user) throw conflict('An account with this email already exists');
  res.status(201).json({ user });
});

usersRouter.patch('/:id', authorize('admin'), async (req, res) => {
  const { id } = parse(IdParam, req.params);
  const body = parse(UpdateUserBody, req.body);
  // An admin cannot lock themselves out by accident.
  if (id === currentUser(req).id && (body.isActive === false || (body.role && body.role !== 'admin'))) {
    throw badRequest('You cannot deactivate or demote your own account');
  }
  const user = await withTransaction(async (db) => {
    const updated = await queryOne<PublicUser>(
      `UPDATE users SET role = coalesce($2, role), is_active = coalesce($3, is_active), name = coalesce($4, name)
       WHERE id = $1 RETURNING ${USER_COLUMNS}`,
      [id, body.role ?? null, body.isActive ?? null, body.name ?? null],
      db,
    );
    if (!updated) throw notFound('User');
    // A role change or deactivation must not wait for old sessions to expire.
    if (body.isActive === false || body.role) await revokeAllSessions(db, id);
    return updated;
  });
  res.json({ user });
});
