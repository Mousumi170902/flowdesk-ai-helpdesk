import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { notFoundHandler } from '../src/middleware/error-handler.js';
import { webApp } from '../src/web-app.js';

describe('serving the web app from the API', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'flowdesk-web-'));
  writeFileSync(path.join(dir, 'index.html'), '<app-root></app-root>');
  writeFileSync(path.join(dir, 'main-ABCD1234.js'), 'console.log(1)');
  const app = express().use(webApp(dir)).use(notFoundHandler);

  it('sends index.html for app routes and caches only hashed bundles for good', async () => {
    const page = await request(app).get('/tickets/FD-1042').set('accept', 'text/html').expect(200);
    expect(page.text).toContain('<app-root>');
    expect(page.headers['cache-control']).toBe('no-cache');

    const bundle = await request(app).get('/main-ABCD1234.js').expect(200);
    expect(bundle.headers['cache-control']).toContain('immutable');

    // A stale bundle name or an unknown API path is a real 404, never the app page.
    await request(app).get('/chunk-GONE0000.js').expect(404);
    const api = await request(app).get('/api/nope').set('accept', 'text/html').expect(404);
    expect(api.body.error.code).toBe('NOT_FOUND');
  });
});
