export const ROLES = ['admin', 'manager', 'agent', 'customer'] as const;
export type Role = (typeof ROLES)[number];

export const STAFF_ROLES: readonly Role[] = ['admin', 'manager', 'agent'];
export const isStaff = (role: Role) => STAFF_ROLES.includes(role);

export const TICKET_STATUSES = [
  'new', 'pending_approval', 'approved', 'rejected', 'in_progress', 'on_hold', 'resolved', 'closed',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const OPEN_STATUSES: readonly TicketStatus[] = ['new', 'pending_approval', 'approved', 'in_progress', 'on_hold'];

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const CATEGORIES = ['hardware', 'software', 'network', 'access', 'billing', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

/** The user attached to a request after the access token is verified. */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}
