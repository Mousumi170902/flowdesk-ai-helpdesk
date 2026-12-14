import path from 'node:path';
import express, { Router } from 'express';

// Angular names its bundles with a content hash (main-ABCD1234.js), so a
// changed file always gets a new name and the old one can be cached for good.
const HASHED_FILE = /-[A-Z0-9]{8}\.(js|css)$/;

/**
 * Serves the built web app, for deployments where one container runs both the
 * app and the API on the same origin. Docker Compose uses nginx for this instead.
 */
export function webApp(dir: string) {
  const root = path.resolve(dir);
  const router = Router();

  router.use(
    express.static(root, {
      index: false,
      setHeaders: (res, file) =>
        res.setHeader('Cache-Control', HASHED_FILE.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    }),
  );

  // Every other page address (/tickets/1042, /dashboard...) is a client-side
  // route: send index.html and let the Angular router take over. API paths and
  // missing files (anything with an extension) still fall through to the 404.
  router.get('/{*path}', (req, res, next) => {
    if (req.path.startsWith('/api/') || path.extname(req.path) || !req.accepts('html')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(root, 'index.html'));
  });

  return router;
}
