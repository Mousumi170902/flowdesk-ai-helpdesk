import { z } from 'zod';
import { CATEGORIES, PRIORITIES, ROLES, TICKET_STATUSES } from '../types.js';

export const Email = z.email().max(254).transform((v) => v.trim().toLowerCase());

// bcrypt ignores everything after 72 bytes, so cap the length there.
export const Password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a digit');

export const PersonName = z.string().trim().min(2).max(100);

export const IdParam = z.object({ id: z.uuid() });

export const Pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** Accepts `?status=new,in_progress` as well as repeated `?status=new&status=in_progress`. */
export const csvEnum = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v),
    z.array(z.enum(values)).optional(),
  );

export const RoleSchema = z.enum(ROLES).meta({ id: 'Role' });
export const StatusSchema = z.enum(TICKET_STATUSES).meta({ id: 'TicketStatus' });
export const PrioritySchema = z.enum(PRIORITIES).meta({ id: 'Priority' });
export const CategorySchema = z.enum(CATEGORIES).meta({ id: 'Category' });
