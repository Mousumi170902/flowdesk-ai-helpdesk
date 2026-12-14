import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
};

/** Turns every thrown error into `{ error: { code, message, details? } }`. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let error: HttpError;
  if (err instanceof HttpError) {
    error = err;
  } else if (err instanceof multer.MulterError) {
    error =
      err.code === 'LIMIT_FILE_SIZE'
        ? new HttpError(413, 'FILE_TOO_LARGE', 'The file is too large')
        : new HttpError(400, 'UPLOAD_ERROR', err.message);
  } else if (err?.type === 'entity.parse.failed') {
    error = new HttpError(400, 'INVALID_JSON', 'The request body is not valid JSON');
  } else if (err?.type === 'entity.too.large') {
    error = new HttpError(413, 'BODY_TOO_LARGE', 'The request body is too large');
  } else if (err?.code === '23505') {
    error = new HttpError(409, 'CONFLICT', 'That record already exists');
  } else {
    logger.error({ err, method: req.method, url: req.originalUrl }, 'Unhandled error');
    error = new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong on our side');
  }

  if (res.headersSent) return;
  res.status(error.status).json({
    error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
  });
};
