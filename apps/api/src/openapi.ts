/**
 * OpenAPI 3.1 document, generated from the same zod schemas that validate the
 * requests, so the docs at /api/docs cannot drift from what the API accepts.
 */
import { OpenAPIRegistry, OpenApiGeneratorV31, type RouteConfig } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { Pagination, RoleSchema } from './lib/schemas.js';
import { AskBody } from './modules/ai/routes.js';
import { LoginBody, RegisterBody } from './modules/auth/routes.js';
import {
  AssignBody,
  CommentBody,
  CreateTicketBody,
  ListTicketsQuery,
  TicketSchema,
  TransitionBody,
  TriageBody,
  TriageResultSchema,
  UpdateTicketBody,
} from './modules/tickets/schemas.js';
import { CreateUserBody, UpdateUserBody } from './modules/users/routes.js';

const registry = new OpenAPIRegistry();
const bearer = registry.registerComponent('securitySchemes', 'bearerAuth', { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' });

const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string().meta({ example: 'VALIDATION_ERROR' }),
      message: z.string(),
      details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    }),
  })
  .meta({ id: 'Error' });

const User = z
  .object({ id: z.uuid(), name: z.string(), email: z.email(), role: RoleSchema, isActive: z.boolean(), createdAt: z.iso.datetime() })
  .meta({ id: 'User' });
const SessionResponse = z.object({ user: User, accessToken: z.string() }).meta({ id: 'Session' });
const IdPath = z.object({ id: z.uuid() });

const json = (schema: z.ZodType, description = 'OK') => ({ description, content: { 'application/json': { schema } } });
const errors = {
  400: json(ErrorSchema, 'Validation failed'),
  401: json(ErrorSchema, 'Not signed in'),
  403: json(ErrorSchema, 'Not allowed for this role'),
};

function route(
  method: RouteConfig['method'],
  path: string,
  tag: string,
  summary: string,
  options: { body?: z.ZodType; query?: z.ZodObject; params?: z.ZodObject; response?: z.ZodType; status?: number; open?: boolean } = {},
) {
  registry.registerPath({
    method,
    path,
    tags: [tag],
    summary,
    ...(options.open ? {} : { security: [{ [bearer.name]: [] }] }),
    request: {
      ...(options.body ? { body: { content: { 'application/json': { schema: options.body } } } } : {}),
      ...(options.query ? { query: options.query } : {}),
      ...(options.params ? { params: options.params } : {}),
    },
    responses: {
      [options.status ?? 200]: options.response ? json(options.response) : { description: 'OK' },
      ...errors,
    },
  });
}

route('post', '/api/auth/register', 'Auth', 'Create a requester account', { body: RegisterBody, response: SessionResponse, status: 201, open: true });
route('post', '/api/auth/login', 'Auth', 'Sign in; sets the httpOnly refresh cookie', { body: LoginBody, response: SessionResponse, open: true });
route('post', '/api/auth/refresh', 'Auth', 'Rotate the refresh cookie and get a new access token (send x-flowdesk-client: web)', { response: SessionResponse, open: true });
route('post', '/api/auth/logout', 'Auth', 'Revoke the session (send x-flowdesk-client: web)', { status: 204, open: true });
route('get', '/api/auth/me', 'Auth', 'The signed-in user', { response: z.object({ user: User }) });

const TicketPage = z.object({ items: z.array(TicketSchema), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() });
route('get', '/api/tickets', 'Tickets', 'List tickets (requesters see only their own)', { query: ListTicketsQuery, response: TicketPage });
route('get', '/api/tickets/stats', 'Tickets', 'Counts by status for dashboard cards');
route('post', '/api/tickets/triage-preview', 'Tickets', 'Suggest category, priority and a reply (AI, or rules fallback)', { body: TriageBody, response: TriageResultSchema });
route('post', '/api/tickets', 'Tickets', 'Raise a ticket', { body: CreateTicketBody, response: z.object({ ticket: TicketSchema }), status: 201 });
route('get', '/api/tickets/{id}', 'Tickets', 'Ticket with comments, attachments, timeline and allowed actions', { params: IdPath });
route('patch', '/api/tickets/{id}', 'Tickets', 'Edit details (requester) or priority/category (staff)', { params: IdPath, body: UpdateTicketBody, response: z.object({ ticket: TicketSchema }) });
route('post', '/api/tickets/{id}/transitions', 'Tickets', 'Move the ticket through the workflow', { params: IdPath, body: TransitionBody, response: z.object({ ticket: TicketSchema }) });
route('post', '/api/tickets/{id}/assign', 'Tickets', 'Assign or unassign (managers)', { params: IdPath, body: AssignBody, response: z.object({ ticket: TicketSchema }) });
route('post', '/api/tickets/{id}/comments', 'Tickets', 'Reply, or add an internal note (staff)', { params: IdPath, body: CommentBody, status: 201 });
registry.registerPath({
  method: 'post',
  path: '/api/tickets/{id}/attachments',
  tags: ['Tickets'],
  summary: 'Upload a file (multipart field "file")',
  security: [{ [bearer.name]: [] }],
  request: {
    params: IdPath,
    body: { content: { 'multipart/form-data': { schema: z.object({ file: z.string().meta({ format: 'binary' }) }) } } },
  },
  responses: { 201: { description: 'Created' }, 413: json(ErrorSchema, 'File too large'), 415: json(ErrorSchema, 'File type not allowed') },
});
route('get', '/api/attachments/{id}', 'Tickets', 'Download an attachment', { params: IdPath });

route('get', '/api/notifications', 'Notifications', 'Latest notifications and unread count', {
  query: z.object({ unread: z.enum(['true', 'false']).optional(), limit: z.number().int().optional() }),
});
route('post', '/api/notifications/{id}/read', 'Notifications', 'Mark one as read', { params: IdPath });
route('post', '/api/notifications/read-all', 'Notifications', 'Mark all as read', { status: 204 });

route('get', '/api/users/assignees', 'Users', 'Active agents and managers with their open load (staff)');
route('get', '/api/users', 'Users', 'List users (admin)', { query: Pagination.extend({ q: z.string().optional(), role: RoleSchema.optional() }) });
route('post', '/api/users', 'Users', 'Create a staff or requester account (admin)', { body: CreateUserBody, response: z.object({ user: User }), status: 201 });
route('patch', '/api/users/{id}', 'Users', 'Change role, name or active flag (admin)', { params: IdPath, body: UpdateUserBody, response: z.object({ user: User }) });

const Days = z.object({ days: z.number().int().min(1).max(365).optional() });
route('get', '/api/reports/summary', 'Reports', 'KPI cards: open, breached, SLA met %, response and resolution times', { query: Days });
route('get', '/api/reports/volume', 'Reports', 'Tickets created and resolved per day', { query: Days });
route('get', '/api/reports/breakdown', 'Reports', 'Counts by category, priority and status', { query: Days });
route('get', '/api/reports/sla', 'Reports', 'SLA met % per priority');
route('get', '/api/reports/agents', 'Reports', 'Per-agent load, resolution time and SLA met %');
route('get', '/api/reports/export.csv', 'Reports', 'Ticket facts as CSV for Power BI / Excel (managers)', {
  query: z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }),
});

route('get', '/api/ai/status', 'AI', 'Whether triage and the analyst run on the AI service or the rules fallback');
route('post', '/api/ai/ask', 'AI', 'Ask a question about ticket data in plain English (managers)', { body: AskBody });
route('get', '/api/health', 'System', 'Liveness and database check', { open: true });

export function buildOpenApiDocument() {
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'FlowDesk API',
      version: '1.0.0',
      description:
        'Service desk API: tickets with an approval workflow, SLAs, realtime notifications (Socket.IO), reporting and AI triage.\n\n' +
        'Sign in with `POST /api/auth/login`, then use **Authorize** with the returned `accessToken`.',
    },
    servers: [{ url: '/' }],
  });
}
