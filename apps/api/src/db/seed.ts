/**
 * Demo data: 10 users across the four roles and 160 tickets spread over the
 * last 60 days, each walked through the real workflow (approval, start, hold,
 * resolve, close) with matching comments, timeline events and SLA outcomes,
 * so the dashboards have realistic history on first run.
 *
 *   npm run db:seed            # only if the database has no users yet
 *   npm run db:seed -- --reset # wipe and reload
 */
import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import { hashPassword } from '../lib/password.js';
import { rulesTriage } from '../modules/tickets/triage.js';
import { requiresApproval, SLA_HOURS } from '../modules/tickets/workflow.js';
import type { Category, Priority, Role, TicketStatus } from '../types.js';
import { pool, withTransaction } from './pool.js';

export const DEMO_PASSWORD = 'Demo@1234';

export const DEMO_USERS: Array<{ name: string; email: string; role: Role }> = [
  { name: 'Aarav Mehta', email: 'admin@flowdesk.dev', role: 'admin' },
  { name: 'Priya Sharma', email: 'manager@flowdesk.dev', role: 'manager' },
  { name: 'Rohan Verma', email: 'agent@flowdesk.dev', role: 'agent' },
  { name: 'Neha Iyer', email: 'neha.iyer@flowdesk.dev', role: 'agent' },
  { name: 'Karan Singh', email: 'karan.singh@flowdesk.dev', role: 'agent' },
  { name: 'Ananya Gupta', email: 'customer@flowdesk.dev', role: 'customer' },
  { name: 'Vikram Rao', email: 'vikram.rao@flowdesk.dev', role: 'customer' },
  { name: 'Sneha Patil', email: 'sneha.patil@flowdesk.dev', role: 'customer' },
  { name: 'Arjun Nair', email: 'arjun.nair@flowdesk.dev', role: 'customer' },
  { name: 'Isha Kapoor', email: 'isha.kapoor@flowdesk.dev', role: 'customer' },
];

const TEMPLATES: Array<{ category: Category; title: string; description: string }> = [
  { category: 'hardware', title: 'Laptop battery drains within an hour', description: 'My laptop battery goes from 100% to 10% in about an hour even with only Chrome open. It started last week after the BIOS update.' },
  { category: 'hardware', title: 'Second monitor not detected on docking station', description: 'The external monitor stays black when I connect through the docking station. Connecting the HDMI cable directly to the laptop works.' },
  { category: 'hardware', title: 'Printer on 3rd floor jams on every job', description: 'The shared printer near the finance bay jams on every print job. The tray has been reloaded twice and it still shows a paper jam error.' },
  { category: 'hardware', title: 'Keyboard keys not responding', description: 'Several keys (E, R and the space bar) stopped responding on my laptop keyboard. An external keyboard works fine.' },
  { category: 'software', title: 'Excel crashes when opening large reports', description: 'Excel crashes every time I open the monthly sales report (about 40 MB). Smaller files open normally. I need this for the review on Friday.' },
  { category: 'software', title: 'Outlook not syncing calendar invites', description: 'Calendar invites accepted on my phone do not show up in Outlook on my laptop. Mail syncs fine, only the calendar is stuck.' },
  { category: 'software', title: 'Request to install Power BI Desktop', description: 'Please install Power BI Desktop on my machine. I need it to build the regional performance dashboards for the operations team.' },
  { category: 'software', title: 'Teams screen sharing shows a black screen', description: 'When I share my screen in Teams, other participants see only a black screen. This started after the latest Teams update.' },
  { category: 'software', title: 'License expired for design software', description: 'My Adobe license shows as expired and I cannot open any project files. The design team has a campaign deadline tomorrow.' },
  { category: 'network', title: 'VPN disconnects every few minutes', description: 'The VPN connection drops every 5 to 10 minutes when working from home. My internet connection is stable on other devices.' },
  { category: 'network', title: 'Wi-Fi very slow in conference room B', description: 'Wi-Fi in conference room B is extremely slow and video calls keep freezing. Other rooms on the same floor are fine.' },
  { category: 'network', title: 'Cannot reach internal wiki from office network', description: 'The internal wiki times out from the office network but loads on mobile data with VPN. Looks like a DNS or firewall issue.' },
  { category: 'network', title: 'Network outage on 2nd floor', description: 'The entire 2nd floor lost network connectivity. Nobody on the floor can reach email or internal systems, all users are affected.' },
  { category: 'access', title: 'Need access to the finance shared drive', description: 'I joined the finance team this week and need read and write access to the Finance shared drive for month-end closing.' },
  { category: 'access', title: 'Account locked after password reset', description: 'My account got locked after I reset my password. I cannot log in to email or the HR portal since this morning.' },
  { category: 'access', title: 'Admin rights needed to install drivers', description: 'I need temporary admin rights to install drivers for the lab equipment that arrived today. The vendor setup requires it.' },
  { category: 'access', title: 'MFA codes not arriving on new phone', description: 'I switched to a new phone and MFA codes no longer arrive. I cannot sign in to any company application without them.' },
  { category: 'billing', title: 'Duplicate charge on software subscription', description: 'Our team was charged twice for the same software subscription this month. Please check the invoice and raise a refund for the duplicate.' },
  { category: 'billing', title: 'Invoice missing GST number', description: 'The invoice we received for the cloud services does not include our GST number, so finance cannot process the payment.' },
  { category: 'billing', title: 'Reimbursement request for home office headset', description: 'Requesting reimbursement for a headset bought for remote work, as per the home office policy. I can share the receipt.' },
  { category: 'other', title: 'Onboarding kit for new joiner', description: 'A new team member joins on Monday. Please prepare a laptop, accounts and the standard onboarding kit for them.' },
  { category: 'other', title: 'Question about data retention policy', description: 'How long are deleted emails kept, and can a deleted mailbox folder be restored after 30 days? Asking for an audit question.' },
];

const STAFF_REPLIES = [
  'Thanks for raising this. I am looking into it now and will update you shortly.',
  'I have picked this up. Could you confirm whether the issue happens on another device as well?',
  'Thanks, I can reproduce this. Working on a fix.',
  'I have started on this and will keep you posted here.',
];
const INTERNAL_NOTES = [
  'Same issue reported last month; the fix from that ticket should apply here.',
  'Checked the logs, looks related to the update rolled out on Monday.',
  'Escalated to the vendor, waiting on their reply.',
];
const REQUESTER_REPLIES = ['Thanks for the quick response!', 'Yes, it happens on the other device too.', 'Any update on this?', 'Thank you, that worked.'];
const RESOLUTION_NOTES = [
  'Fixed and verified with the requester. Closing this out once you confirm.',
  'The configuration has been updated. Please check and let us know.',
  'Replaced the faulty component; everything is working now.',
];

/** Small deterministic PRNG (mulberry32), so every seed run produces the same story. */
function prng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOUR = 3_600_000;

export async function seedDemoData(options: { reset?: boolean } = {}) {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  return withTransaction(async (db) => {
    if (options.reset) {
      await db.query(`TRUNCATE users, refresh_tokens, tickets, ticket_comments, ticket_attachments, ticket_events, notifications RESTART IDENTITY CASCADE`);
      await db.query(`ALTER SEQUENCE ticket_number_seq RESTART WITH 1001`);
    } else {
      const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
      if (rows[0]!.n > 0) return null;
    }

    const ids: Record<string, string> = {};
    for (const u of DEMO_USERS) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO users (name, email, password_hash, role, created_at) VALUES ($1, $2, $3, $4, now() - interval '90 days') RETURNING id`,
        [u.name, u.email, passwordHash, u.role],
      );
      ids[u.email] = rows[0]!.id;
    }
    const byRole = (role: Role) => DEMO_USERS.filter((u) => u.role === role).map((u) => ids[u.email]!);
    const [admin, manager] = [byRole('admin')[0]!, byRole('manager')[0]!];
    const agents = byRole('agent');
    const customers = byRole('customer');

    const random = prng(20261214);
    const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
    const between = (min: number, max: number) => min + random() * (max - min);
    const now = Date.now();

    const count = 160;
    // More tickets recently than 60 days ago, like a growing team.
    const createdTimes = Array.from({ length: count }, () => now - Math.pow(random(), 1.7) * 60 * 24 * HOUR).sort((a, b) => a - b);
    let tickets = 0;

    for (const createdMs of createdTimes) {
      const template = pick(TEMPLATES);
      const r = random();
      const priority: Priority = template.title.includes('outage') ? 'urgent' : r < 0.2 ? 'low' : r < 0.65 ? 'medium' : r < 0.9 ? 'high' : 'urgent';
      const requester = pick(customers);
      const triage = rulesTriage(template);
      const t = random();
      const triagedBy = t < 0.7 ? 'ai' : t < 0.9 ? 'rules' : 'manual';
      const slaMs = SLA_HOURS[priority] * HOUR;
      // Agents are not equally fast: Rohan resolves quickest, Karan slowest.
      const agentIndex = Math.floor(random() * agents.length);
      const assignee = agents[agentIndex]!;
      const speed = [0.6, 0.85, 1.1][agentIndex]!;

      const events: Array<{ at: number; actor: string | null; type: string; from?: string; to?: string; note?: string }> = [];
      const comments: Array<{ at: number; author: string; body: string; internal: boolean }> = [];
      // Widened on purpose: `move` reassigns it inside a closure, which TS does not track.
      let status = (requiresApproval(template.category) ? 'pending_approval' : 'new') as TicketStatus;
      let cursor = createdMs;
      let assigneeId: string | null = null;
      let approvedBy: string | null = null;
      let decisionNote: string | null = null;
      let firstResponse: number | null = null;
      let resolvedAt: number | null = null;
      let closedAt: number | null = null;
      events.push({ at: cursor, actor: requester, type: 'created', to: status, note: `Triaged by ${triagedBy}` });

      // Walk the workflow; stop at the first step that would happen in the future.
      const step = (hours: number) => {
        cursor += hours * HOUR;
        return cursor < now;
      };
      const move = (to: TicketStatus, actor: string, note?: string) => {
        events.push({ at: cursor, actor, type: 'status_changed', from: status, to, ...(note ? { note } : {}) });
        status = to;
      };

      walk: {
        if (status === 'pending_approval') {
          // Most approvals are quick; some wait a day or more for the manager.
          if (!step(random() < 0.3 ? between(6, 40) : between(0.3, 5))) break walk;
          const approver = random() < 0.8 ? manager : admin;
          approvedBy = approver;
          if (random() < 0.12) {
            decisionNote = 'Not covered by policy; please raise it with your team lead first.';
            move('rejected', approver, decisionNote);
            break walk;
          }
          decisionNote = random() < 0.5 ? 'Approved.' : null;
          move('approved', approver, decisionNote ?? undefined);
        }

        if (!step(between(0.1, 0.35) * SLA_HOURS[priority] * speed)) break walk;
        assigneeId = assignee;
        events.push({ at: cursor, actor: assignee, type: 'assigned', to: DEMO_USERS.find((u) => ids[u.email] === assignee)!.name });
        move('in_progress', assignee);
        firstResponse = cursor;
        comments.push({ at: cursor + 60_000, author: assignee, body: pick(STAFF_REPLIES), internal: false });
        if (random() < 0.3) comments.push({ at: cursor + 30 * 60_000, author: assignee, body: pick(INTERNAL_NOTES), internal: true });
        if (random() < 0.4) comments.push({ at: cursor + 2 * HOUR, author: requester, body: pick(REQUESTER_REPLIES), internal: false });
        // A few tickets stall and stay open past their deadline.
        if (random() < 0.06) break walk;

        if (random() < 0.15) {
          if (!step(between(0.1, 0.3) * SLA_HOURS[priority])) break walk;
          move('on_hold', assignee, 'Waiting for the requester to share more details.');
          if (random() < 0.35) break walk;
          if (!step(between(2, 20))) break walk;
          move('in_progress', assignee);
        }

        // Roughly one in five tickets ends up resolved after its SLA deadline.
        const resolveAt = createdMs + slaMs * between(0.25, 1.35) * speed;
        if (resolveAt <= cursor) cursor += 0.5 * HOUR;
        else cursor = resolveAt;
        if (cursor >= now) break walk;
        move('resolved', assignee);
        resolvedAt = cursor;
        comments.push({ at: cursor, author: assignee, body: pick(RESOLUTION_NOTES), internal: false });

        if (random() < 0.75) {
          if (!step(between(1, 48))) break walk;
          const closer = random() < 0.8 ? requester : manager;
          move('closed', closer);
          closedAt = cursor;
        }
      }

      const slaDue = createdMs + slaMs;
      const lastActivity = Math.max(...events.map((e) => e.at), ...comments.map((c) => c.at).filter((at) => at < now));
      const isOpen = ['new', 'pending_approval', 'approved', 'in_progress', 'on_hold'].includes(status);
      // Mark past SLA alerts as already sent, so the monitor does not replay 60 days of history on start.
      const warningAt = createdMs + slaMs * 0.75;
      const warned = isOpen && now >= warningAt ? new Date(Math.min(now, slaDue)) : null;
      const breachSent = isOpen && now >= slaDue ? new Date(slaDue) : null;
      if (breachSent) events.push({ at: slaDue, actor: null, type: 'sla_breached', note: 'SLA deadline passed' });

      const { rows } = await db.query<{ id: string; code: string }>(
        `INSERT INTO tickets (title, description, category, priority, status, requester_id, assignee_id, approved_by,
                              decision_note, sla_due_at, first_response_at, resolved_at, closed_at, triaged_by,
                              ai_summary, ai_suggested_reply, sla_warning_sent_at, sla_breach_sent_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
         RETURNING id, code`,
        [
          template.title, template.description, template.category, priority, status, requester, assigneeId, approvedBy,
          decisionNote, new Date(slaDue), firstResponse && new Date(firstResponse), resolvedAt && new Date(resolvedAt),
          closedAt && new Date(closedAt), triagedBy, triage.summary, triage.suggestedReply, warned, breachSent,
          new Date(createdMs), new Date(lastActivity),
        ],
      );
      const ticket = rows[0]!;
      tickets++;

      for (const e of events.sort((a, b) => a.at - b.at)) {
        await db.query(
          `INSERT INTO ticket_events (ticket_id, actor_id, type, from_value, to_value, note, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [ticket.id, e.actor, e.type, e.from ?? null, e.to ?? null, e.note ?? null, new Date(e.at)],
        );
      }
      for (const c of comments.filter((c) => c.at < now)) {
        await db.query(
          `INSERT INTO ticket_comments (ticket_id, author_id, body, is_internal, created_at) VALUES ($1, $2, $3, $4, $5)`,
          [ticket.id, c.author, c.body, c.internal, new Date(c.at)],
        );
      }

      // A few unread notifications so the bell has something to show on first login.
      const recent = now - createdMs < 3 * 24 * HOUR;
      const label = `${ticket.code} · ${template.title}`;
      if (status === 'pending_approval') {
        await addNotification(db, manager, 'approval_requested', 'Approval needed', label, ticket.id, createdMs);
      }
      if (assigneeId && isOpen && recent) {
        await addNotification(db, assigneeId, 'ticket_assigned', 'Ticket assigned to you', label, ticket.id, createdMs);
      }
      if (status === 'resolved' && recent) {
        await addNotification(db, requester, 'ticket_resolve', 'Ticket resolved: please confirm', label, ticket.id, resolvedAt!);
      }
    }
    return { users: DEMO_USERS.length, tickets };
  });
}

async function addNotification(
  db: pg.PoolClient,
  userId: string,
  type: string,
  title: string,
  body: string,
  ticketId: string,
  at: number,
) {
  await db.query(
    `INSERT INTO notifications (user_id, type, title, body, ticket_id, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, type, title, body, ticketId, new Date(at)],
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const reset = process.argv.includes('--reset');
  const { migrate } = await import('./migrate.js');
  await migrate();
  const result = await seedDemoData({ reset });
  console.log(
    result
      ? `Seeded ${result.users} users and ${result.tickets} tickets. Every demo account uses the password ${DEMO_PASSWORD}.`
      : 'Database already has users; run with --reset to replace them with demo data.',
  );
  await pool.end();
}
