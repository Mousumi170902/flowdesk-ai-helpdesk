export type Role = 'admin' | 'manager' | 'agent' | 'customer';
export type TicketStatus =
  | 'new'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'in_progress'
  | 'on_hold'
  | 'resolved'
  | 'closed';
export type Priority = 'low' | 'medium' | 'high' | 'urgent';
export type Category = 'hardware' | 'software' | 'network' | 'access' | 'billing' | 'other';
export type TicketAction = 'approve' | 'reject' | 'start' | 'hold' | 'resume' | 'resolve' | 'reopen' | 'close' | 'cancel';

export const STATUSES: TicketStatus[] = ['new', 'pending_approval', 'approved', 'in_progress', 'on_hold', 'resolved', 'closed', 'rejected'];
export const OPEN_STATUSES: TicketStatus[] = ['new', 'pending_approval', 'approved', 'in_progress', 'on_hold'];
export const PRIORITIES: Priority[] = ['urgent', 'high', 'medium', 'low'];
export const CATEGORIES: Category[] = ['hardware', 'software', 'network', 'access', 'billing', 'other'];

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
}

export interface Session {
  user: User;
  accessToken: string;
}

export interface Ticket {
  id: string;
  number: number;
  code: string;
  title: string;
  description: string;
  category: Category;
  priority: Priority;
  status: TicketStatus;
  requesterId: string;
  requesterName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  decisionNote: string | null;
  slaDueAt: string;
  slaBreached: boolean;
  firstResponseAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  triagedBy: 'ai' | 'rules' | 'manual';
  aiSummary: string | null;
  aiSuggestedReply: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Comment {
  id: string;
  body: string;
  isInternal: boolean;
  createdAt: string;
  authorId: string;
  authorName: string;
  authorRole: Role;
}

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: string;
  uploadedBy: string;
}

export interface TicketEvent {
  id: number;
  type: string;
  from: string | null;
  to: string | null;
  note: string | null;
  createdAt: string;
  actorName: string | null;
}

export interface TicketDetail {
  ticket: Ticket;
  comments: Comment[];
  attachments: Attachment[];
  events: TicketEvent[];
  allowedActions: TicketAction[];
  permissions: { editDetails: boolean; triage: boolean; assign: boolean; comment: boolean; internalNote: boolean };
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TicketQuery {
  status?: TicketStatus[];
  priority?: Priority[];
  category?: Category[];
  assignee?: string;
  requester?: 'me';
  breached?: boolean;
  q?: string;
  sort?: 'newest' | 'oldest' | 'priority' | 'sla' | 'updated';
  page?: number;
  pageSize?: number;
}

export interface TicketStats {
  byStatus: Partial<Record<TicketStatus, number>>;
  total: number;
  open: number;
  breached: number;
  assignedToMeOpen: number;
}

export interface TriageSuggestion {
  category: Category;
  priority: Priority;
  summary: string;
  suggestedReply: string;
  source: 'ai' | 'rules';
  requiresApproval: boolean;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  ticketId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface TicketChange {
  id: string;
  code: string;
  status: TicketStatus;
  kind: string;
}

export interface Assignee {
  id: string;
  name: string;
  role: Role;
  openTickets: number;
}

export interface Summary {
  days: number;
  openTickets: number;
  unassigned: number;
  pendingApproval: number;
  breachedOpen: number;
  createdInPeriod: number;
  resolvedInPeriod: number;
  avgResolutionHours: number | null;
  avgFirstResponseMinutes: number | null;
  slaMetPct: number | null;
  aiTriagedPct: number | null;
}

export interface VolumePoint {
  day: string;
  created: number;
  resolved: number;
}

export interface Breakdown {
  days: number;
  byCategory: Array<{ key: Category; count: number }>;
  byPriority: Array<{ key: Priority; count: number }>;
  byStatus: Array<{ key: TicketStatus; count: number }>;
}

export interface SlaRow {
  priority: Priority;
  total: number;
  breached: number;
  metPct: number | null;
}

export interface AgentRow {
  agentId: string;
  agent: string;
  openTickets: number;
  resolvedTickets: number;
  avgResolutionHours: number | null;
  slaMetPct: number | null;
}

export interface AiStatus {
  triage: 'ai' | 'rules';
  analyst: boolean;
}

export interface AskAnswer {
  answer: string;
  queries: Array<{ sql: string; rowCount: number }>;
  table: { columns: string[]; rows: unknown[][] } | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Array<{ path: string; message: string }> };
}
