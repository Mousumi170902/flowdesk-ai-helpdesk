/**
 * Classifies a new ticket. The AI service (Claude) is tried first; if it is not
 * configured, slow, or failing, a keyword-rules classifier answers instead, so
 * ticket creation never depends on the AI being up.
 */
import { z } from 'zod';
import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';
import { CATEGORIES, PRIORITIES, type Category, type Priority } from '../../types.js';

export interface TriageInput {
  title: string;
  description: string;
}

export interface TriageResult {
  category: Category;
  priority: Priority;
  summary: string;
  suggestedReply: string;
  source: 'ai' | 'rules';
}

const CATEGORY_KEYWORDS: Record<Exclude<Category, 'other'>, string[]> = {
  access: ['access', 'permission', 'permissions', 'password', 'locked out', 'account', 'sso', 'mfa', '2fa', 'role', 'login', 'log in', 'sign in'],
  billing: ['invoice', 'billing', 'payment', 'refund', 'charged', 'charge', 'subscription', 'gst', 'receipt', 'reimbursement'],
  network: ['network', 'wifi', 'wi-fi', 'internet', 'vpn', 'dns', 'router', 'lan', 'bandwidth', 'connectivity', 'firewall'],
  hardware: ['laptop', 'printer', 'monitor', 'keyboard', 'mouse', 'battery', 'screen', 'charger', 'headset', 'docking', 'webcam'],
  software: ['software', 'install', 'update', 'crash', 'crashes', 'error', 'bug', 'excel', 'outlook', 'license', 'application', 'app', 'teams'],
};

const PRIORITY_KEYWORDS: Array<[Priority, string[]]> = [
  ['urgent', ['outage', 'down for everyone', 'production down', 'security', 'breach', 'data loss', 'ransomware', 'all users', 'entire team', 'urgent']],
  ['high', ['not working', 'blocked', 'cannot', "can't", 'unable', 'failed', 'failing', 'deadline', 'stopped']],
  ['low', ['request', 'question', 'how do i', 'how to', 'minor', 'when possible', 'nice to have', 'suggestion']],
];

const REPLIES: Record<Category, string> = {
  access: 'Thanks for reaching out. Access changes need a manager’s approval; once approved we will grant it and confirm here.',
  billing: 'Thanks for reaching out. We are checking this with the billing team and will update you here, usually within one business day.',
  network: 'Thanks for reporting this. Could you tell us your location and whether a wired connection works? We are looking into it.',
  hardware: 'Thanks for reporting this. Please share the device’s asset tag if you have it; an agent will contact you to arrange a fix or swap.',
  software: 'Thanks for reporting this. Could you share the exact error message or a screenshot? It helps us reproduce the problem quickly.',
  other: 'Thanks for reaching out. An agent will review your request and reply here shortly.',
};

const countMatches = (text: string, words: string[]) =>
  words.reduce((n, w) => n + (new RegExp(`(^|\\W)${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\W|$)`, 'i').test(text) ? 1 : 0), 0);

export function rulesTriage({ title, description }: TriageInput): TriageResult {
  const text = `${title}\n${description}`;
  let category: Category = 'other';
  let best = 0;
  for (const [candidate, words] of Object.entries(CATEGORY_KEYWORDS) as Array<[Category, string[]]>) {
    // Words in the title count double: people put the gist there.
    const score = countMatches(title, words) * 2 + countMatches(description, words);
    if (score > best) [category, best] = [candidate, score];
  }
  const priority = PRIORITY_KEYWORDS.find(([, words]) => countMatches(text, words) > 0)?.[0] ?? 'medium';
  const firstSentence = description.trim().split(/(?<=[.!?])\s/)[0] ?? description;
  const summary = firstSentence.length > 160 ? `${firstSentence.slice(0, 157)}...` : firstSentence;
  return { category, priority, summary, suggestedReply: REPLIES[category], source: 'rules' };
}

const AiTriageResponse = z.object({
  category: z.enum(CATEGORIES),
  priority: z.enum(PRIORITIES),
  summary: z.string().min(1).max(500),
  suggested_reply: z.string().min(1).max(2000),
});

export function aiHeaders(): Record<string, string> {
  return {
    'content-type': 'application/json',
    ...(config.AI_SERVICE_TOKEN ? { 'x-internal-token': config.AI_SERVICE_TOKEN } : {}),
  };
}

async function aiTriage(input: TriageInput): Promise<TriageResult | null> {
  if (!config.AI_SERVICE_URL) return null;
  try {
    const response = await fetch(`${config.AI_SERVICE_URL}/triage`, {
      method: 'POST',
      headers: aiHeaders(),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(config.AI_TIMEOUT_MS),
    });
    if (!response.ok) {
      logger.warn({ status: response.status }, 'AI triage unavailable, using rules');
      return null;
    }
    const parsed = AiTriageResponse.safeParse(await response.json());
    if (!parsed.success) {
      logger.warn({ issues: parsed.error.issues }, 'AI triage returned an unexpected shape, using rules');
      return null;
    }
    const { suggested_reply, ...rest } = parsed.data;
    return { ...rest, suggestedReply: suggested_reply, source: 'ai' };
  } catch (error) {
    logger.warn({ err: error }, 'AI triage failed, using rules');
    return null;
  }
}

export async function triage(input: TriageInput): Promise<TriageResult> {
  return (await aiTriage(input)) ?? rulesTriage(input);
}
