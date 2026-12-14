import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../../config.js';
import { HttpError, parse } from '../../lib/errors.js';
import { IdParam } from '../../lib/schemas.js';
import { authenticate, currentUser } from '../../middleware/auth.js';
import { aiLimiter } from '../../middleware/rate-limit.js';
import { AssignBody, CommentBody, CreateTicketBody, ListTicketsQuery, TransitionBody, TriageBody, UpdateTicketBody } from './schemas.js';
import * as tickets from './service.js';
import { triage } from './triage.js';
import { requiresApproval } from './workflow.js';

/** Upload types we accept, mapped to the extension we store them under. The
 * stored name never comes from the client, so it cannot traverse paths. */
export const ALLOWED_UPLOADS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};

export const uploadDir = path.resolve(config.UPLOAD_DIR);

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, done) => done(null, `${randomUUID()}${ALLOWED_UPLOADS[file.mimetype] ?? ''}`),
  }),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, done) => {
    if (ALLOWED_UPLOADS[file.mimetype]) done(null, true);
    else done(new HttpError(415, 'UNSUPPORTED_FILE_TYPE', 'Allowed files: images, PDF, text, CSV, Word and Excel'));
  },
});

/** Keeps the display name readable but free of path parts and control characters. */
const cleanFileName = (name: string) =>
  path.basename(name).replace(/[\u0000-\u001f\u007f"\\]/g, '').slice(0, 200) || 'file';

export const ticketsRouter = Router();
ticketsRouter.use(authenticate);

ticketsRouter.get('/', async (req, res) => {
  res.json(await tickets.listTickets(currentUser(req), parse(ListTicketsQuery, req.query)));
});

ticketsRouter.get('/stats', async (req, res) => {
  res.json(await tickets.ticketStats(currentUser(req)));
});

/** Lets the "new ticket" form show the suggested category and priority before submitting. */
ticketsRouter.post('/triage-preview', aiLimiter, async (req, res) => {
  const result = await triage(parse(TriageBody, req.body));
  res.json({ ...result, requiresApproval: requiresApproval(result.category) });
});

ticketsRouter.post('/', aiLimiter, async (req, res) => {
  const body = parse(CreateTicketBody, req.body);
  // Triage even when the requester picked category and priority: staff still
  // get the summary and the draft reply.
  const suggestion = await triage(body);
  res.status(201).json({ ticket: await tickets.createTicket(currentUser(req), body, suggestion) });
});

ticketsRouter.get('/:id', async (req, res) => {
  const { id } = parse(IdParam, req.params);
  res.json(await tickets.getTicketDetail(id, currentUser(req)));
});

ticketsRouter.patch('/:id', async (req, res) => {
  const { id } = parse(IdParam, req.params);
  res.json({ ticket: await tickets.updateTicket(id, currentUser(req), parse(UpdateTicketBody, req.body)) });
});

ticketsRouter.post('/:id/transitions', async (req, res) => {
  const { id } = parse(IdParam, req.params);
  const { action, note } = parse(TransitionBody, req.body);
  res.json({ ticket: await tickets.transitionTicket(id, currentUser(req), action, note) });
});

ticketsRouter.post('/:id/assign', async (req, res) => {
  const { id } = parse(IdParam, req.params);
  const { assigneeId } = parse(AssignBody, req.body);
  res.json({ ticket: await tickets.assignTicket(id, currentUser(req), assigneeId) });
});

ticketsRouter.post('/:id/comments', async (req, res) => {
  const { id } = parse(IdParam, req.params);
  res.status(201).json({ comment: await tickets.addComment(id, currentUser(req), parse(CommentBody, req.body)) });
});

ticketsRouter.post(
  '/:id/attachments',
  // Check access before accepting any bytes.
  async (req, _res, next) => {
    await tickets.assertCanAttach(parse(IdParam, req.params).id, currentUser(req));
    next();
  },
  upload.single('file'),
  async (req, res) => {
    const { id } = parse(IdParam, req.params);
    if (!req.file) throw new HttpError(400, 'FILE_REQUIRED', 'Send the file in a multipart field named "file"');
    const attachment = await tickets.addAttachment(id, currentUser(req), {
      originalName: cleanFileName(req.file.originalname),
      storedName: req.file.filename,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });
    res.status(201).json({ attachment });
  },
);

export const attachmentsRouter = Router();
attachmentsRouter.use(authenticate);

attachmentsRouter.get('/:id', async (req, res) => {
  const { id } = parse(IdParam, req.params);
  const file = await tickets.getAttachment(id, currentUser(req));
  // Always a download, never rendered inline, so an uploaded HTML/SVG cannot run in our origin.
  res.download(path.join(uploadDir, file.storedName), file.originalName, {
    headers: { 'Content-Type': file.mimeType, 'X-Content-Type-Options': 'nosniff' },
  });
});
