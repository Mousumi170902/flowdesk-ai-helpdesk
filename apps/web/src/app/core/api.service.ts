import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map } from 'rxjs';
import type {
  AgentRow,
  AiStatus,
  AskAnswer,
  Assignee,
  Attachment,
  Breakdown,
  Category,
  Comment,
  Page,
  Priority,
  Role,
  SlaRow,
  Summary,
  Ticket,
  TicketAction,
  TicketDetail,
  TicketQuery,
  TicketStats,
  TriageSuggestion,
  User,
  VolumePoint,
} from './models';

/** Builds query params, joining arrays as `a,b` and skipping empty values. */
function params(values: object): HttpParams {
  let p = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) continue;
    p = p.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  return p;
}

/** Typed client for the FlowDesk REST API. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  // Tickets
  tickets(query: TicketQuery) {
    return this.http.get<Page<Ticket>>('/api/tickets', { params: params(query) });
  }
  ticketStats() {
    return this.http.get<TicketStats>('/api/tickets/stats');
  }
  ticket(id: string) {
    return this.http.get<TicketDetail>(`/api/tickets/${id}`);
  }
  triagePreview(title: string, description: string) {
    return this.http.post<TriageSuggestion>('/api/tickets/triage-preview', { title, description });
  }
  createTicket(body: { title: string; description: string; category?: Category; priority?: Priority }) {
    return this.http.post<{ ticket: Ticket }>('/api/tickets', body).pipe(map((r) => r.ticket));
  }
  updateTicket(id: string, patch: Partial<Pick<Ticket, 'title' | 'description' | 'category' | 'priority'>>) {
    return this.http.patch<{ ticket: Ticket }>(`/api/tickets/${id}`, patch).pipe(map((r) => r.ticket));
  }
  transition(id: string, action: TicketAction, note?: string) {
    return this.http.post<{ ticket: Ticket }>(`/api/tickets/${id}/transitions`, { action, note }).pipe(map((r) => r.ticket));
  }
  assign(id: string, assigneeId: string | null) {
    return this.http.post<{ ticket: Ticket }>(`/api/tickets/${id}/assign`, { assigneeId }).pipe(map((r) => r.ticket));
  }
  comment(id: string, body: string, isInternal: boolean) {
    return this.http.post<{ comment: Comment }>(`/api/tickets/${id}/comments`, { body, isInternal }).pipe(map((r) => r.comment));
  }
  upload(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return this.http.post<{ attachment: Attachment }>(`/api/tickets/${id}/attachments`, form).pipe(map((r) => r.attachment));
  }
  downloadAttachment(id: string) {
    return this.http.get(`/api/attachments/${id}`, { responseType: 'blob' });
  }
  assignees() {
    return this.http.get<{ items: Assignee[] }>('/api/users/assignees').pipe(map((r) => r.items));
  }

  // Reports
  summary(days: number) {
    return this.http.get<Summary>('/api/reports/summary', { params: params({ days }) });
  }
  volume(days: number) {
    return this.http.get<{ items: VolumePoint[] }>('/api/reports/volume', { params: params({ days }) }).pipe(map((r) => r.items));
  }
  breakdown(days: number) {
    return this.http.get<Breakdown>('/api/reports/breakdown', { params: params({ days }) });
  }
  sla() {
    return this.http.get<{ items: SlaRow[] }>('/api/reports/sla').pipe(map((r) => r.items));
  }
  agents() {
    return this.http.get<{ items: AgentRow[] }>('/api/reports/agents').pipe(map((r) => r.items));
  }
  exportCsv(from?: string, to?: string) {
    return this.http.get('/api/reports/export.csv', { params: params({ from, to }), responseType: 'blob' });
  }

  // AI
  aiStatus() {
    return this.http.get<AiStatus>('/api/ai/status');
  }
  ask(question: string) {
    return this.http.post<AskAnswer>('/api/ai/ask', { question });
  }

  // Users (admin)
  users(query: { q?: string; role?: Role; page?: number; pageSize?: number }) {
    return this.http.get<Page<User>>('/api/users', { params: params(query) });
  }
  createUser(body: { name: string; email: string; password: string; role: Role }) {
    return this.http.post<{ user: User }>('/api/users', body).pipe(map((r) => r.user));
  }
  updateUser(id: string, patch: { role?: Role; isActive?: boolean; name?: string }) {
    return this.http.patch<{ user: User }>(`/api/users/${id}`, patch).pipe(map((r) => r.user));
  }
}

/** Saves a downloaded blob under `filename`. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The API's error message, or a generic one for network failures. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const body = (error as { error?: { error?: { message?: string; details?: Array<{ path: string; message: string }> } } })?.error?.error;
  if (body?.details?.length) return body.details.map((d) => d.message).join('. ');
  return body?.message ?? fallback;
}
