import { z } from 'zod';
import { CategorySchema, csvEnum, Pagination, PrioritySchema, StatusSchema } from '../../lib/schemas.js';
import { CATEGORIES, PRIORITIES, TICKET_STATUSES } from '../../types.js';
import { ACTIONS } from './workflow.js';

const Title = z.string().trim().min(5, 'Title must be at least 5 characters').max(150);
const Description = z.string().trim().min(10, 'Please describe the problem in at least 10 characters').max(5000);

export const TriageBody = z.object({ title: Title, description: Description }).meta({ id: 'TriageRequest' });

export const CreateTicketBody = z
  .object({
    title: Title,
    description: Description,
    category: CategorySchema.optional(),
    priority: PrioritySchema.optional(),
  })
  .meta({ id: 'CreateTicketRequest' });

export const UpdateTicketBody = z
  .object({
    title: Title.optional(),
    description: Description.optional(),
    category: CategorySchema.optional(),
    priority: PrioritySchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update')
  .meta({ id: 'UpdateTicketRequest' });

export const TransitionBody = z
  .object({ action: z.enum(ACTIONS), note: z.string().trim().max(1000).optional() })
  .meta({ id: 'TransitionRequest' });

export const AssignBody = z.object({ assigneeId: z.uuid().nullable() }).meta({ id: 'AssignRequest' });

export const CommentBody = z
  .object({ body: z.string().trim().min(1).max(5000), isInternal: z.boolean().default(false) })
  .meta({ id: 'CommentRequest' });

export const ListTicketsQuery = Pagination.extend({
  status: csvEnum(TICKET_STATUSES),
  priority: csvEnum(PRIORITIES),
  category: csvEnum(CATEGORIES),
  assignee: z.union([z.literal('me'), z.literal('unassigned'), z.uuid()]).optional(),
  requester: z.literal('me').optional(),
  breached: z.stringbool().optional(),
  q: z.string().trim().min(1).max(200).optional(),
  sort: z.enum(['newest', 'oldest', 'priority', 'sla', 'updated']).default('newest'),
});

export const TicketSchema = z
  .object({
    id: z.uuid(),
    number: z.number().int(),
    code: z.string().meta({ example: 'FD-1042' }),
    title: z.string(),
    description: z.string(),
    category: CategorySchema,
    priority: PrioritySchema,
    status: StatusSchema,
    requesterId: z.uuid(),
    requesterName: z.string(),
    assigneeId: z.uuid().nullable(),
    assigneeName: z.string().nullable(),
    approvedById: z.uuid().nullable(),
    approvedByName: z.string().nullable(),
    decisionNote: z.string().nullable(),
    slaDueAt: z.iso.datetime(),
    slaBreached: z.boolean(),
    firstResponseAt: z.iso.datetime().nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    closedAt: z.iso.datetime().nullable(),
    triagedBy: z.enum(['ai', 'rules', 'manual']),
    aiSummary: z.string().nullable(),
    aiSuggestedReply: z.string().nullable().meta({ description: 'Draft reply for staff; null for requesters' }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Ticket' });

export const TriageResultSchema = z
  .object({
    category: CategorySchema,
    priority: PrioritySchema,
    summary: z.string(),
    suggestedReply: z.string(),
    source: z.enum(['ai', 'rules']),
    requiresApproval: z.boolean(),
  })
  .meta({ id: 'TriageResult' });
