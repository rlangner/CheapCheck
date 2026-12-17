import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import type { QuerySpec, StreamEvent } from '../shared/types.js';
import {
  getEffectiveSettings,
  toPublicSettings,
  updateSettings,
  type SettingsUpdatePayload,
} from './config.js';
import type { AppDatabase } from './db.js';
import {
  closeVisibleBrowserSession,
  openVisibleBrowserSession,
} from './extractors/browser.js';
import {
  captureVisibleBrowserResult,
  getRunEmitter,
  refilterSearchRun,
  refreshSingleResult,
  sortVerifiedResults,
  startSearchRun,
  type PipelineDeps,
} from './pipeline/verify.js';

export function createApp(db: AppDatabase, deps?: PipelineDeps): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // --- Settings ---
  app.get('/api/settings', (_req, res) => {
    const settings = getEffectiveSettings(db);
    res.json(toPublicSettings(settings));
  });

  app.put('/api/settings', (req, res) => {
    const updated = updateSettings(db, (req.body ?? {}) as SettingsUpdatePayload);
    res.json(toPublicSettings(updated));
  });

  app.post('/api/cache/clear', (_req, res) => {
    db.clearUrlCache();
    res.json({ ok: true });
  });

  // --- Search Runs ---
  app.get('/api/searches', (req, res) => {
    const limit = Number.parseInt(String(req.query.limit ?? '30'), 10);
    const items = db.listSearchHistory(Number.isFinite(limit) ? Math.min(100, Math.max(1, limit)) : 30);
    res.json({ searches: items });
  });

  app.get('/api/searches/:id', (req, res) => {
    const run = db.getSearchRun(req.params.id);
    if (!run) {
      res.status(404).json({ error: 'Search run not found' });
      return;
    }
    run.results = sortVerifiedResults(run.results);
    res.json({ run });
  });

  app.delete('/api/searches/:id', (req, res) => {
    db.deleteSearchRun(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/searches', (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        query?: string;
        manualUrls?: string[];
        spec?: QuerySpec;
        forceRefresh?: boolean;
      };
      const run = startSearchRun({
        db,
        query: typeof body.query === 'string' ? body.query : '',
        manualUrls: Array.isArray(body.manualUrls) ? body.manualUrls.map(String) : [],
        specOverride: body.spec,
        forceRefresh: Boolean(body.forceRefresh),
        deps,
      });
      res.status(201).json({ run });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/searches/:id/stream', (req, res) => {
    const runId = req.params.id;
    const run = db.getSearchRun(runId);
    if (!run) {
      res.status(404).json({ error: 'Search run not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (event: StreamEvent) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    // Always send current snapshot immediately
    run.results = sortVerifiedResults(run.results);
    if (run.status === 'completed') {
      send({ type: 'run_completed', run });
      res.end();
      return;
    }
    if (run.status === 'error') {
      send({ type: 'run_error', error: run.error || 'Search failed' });
      res.end();
      return;
    }

    send({ type: 'run_started', run });

    const emitter = getRunEmitter(runId);
    if (!emitter) {
      // Run finished between lookup and subscription
      const latest = db.getSearchRun(runId);
      if (latest) {
        latest.results = sortVerifiedResults(latest.results);
        send({ type: 'run_completed', run: latest });
      }
      res.end();
      return;
    }

    const onEvent = (event: StreamEvent) => {
      send(event);
      if (event.type === 'run_completed' || event.type === 'run_error') {
        emitter.off('event', onEvent);
        res.end();
      }
    };

    emitter.on('event', onEvent);
    req.on('close', () => {
      emitter.off('event', onEvent);
    });
  });

  app.post('/api/searches/:id/refilter', async (req, res) => {
    try {
      const spec = (req.body as { spec?: QuerySpec })?.spec;
      if (!spec || typeof spec !== 'object') {
        res.status(400).json({ error: 'Missing spec payload' });
        return;
      }
      const updatedRun = await refilterSearchRun(db, req.params.id, spec, deps);
      res.json({ run: updatedRun });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/searches/:id/results/:resultId/refresh', async (req, res) => {
    try {
      const result = await refreshSingleResult(db, req.params.id, req.params.resultId, deps);
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- User-Assisted Visible Browser Handoff ---
  app.post('/api/browser/open', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { url?: string; runId?: string; resultId?: string };
      if (!body.url) {
        res.status(400).json({ error: 'Missing url' });
        return;
      }
      const session = await openVisibleBrowserSession(body.url, body.runId, body.resultId);
      res.json({ session });
    } catch (err) {
      res.status(500).json({
        error: `Failed to open visible browser: ${(err as Error).message}`,
      });
    }
  });

  app.post('/api/browser/:sessionId/capture', async (req, res) => {
    try {
      const captured = await captureVisibleBrowserResult(db, req.params.sessionId, deps);
      res.json(captured);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/browser/:sessionId/close', async (req, res) => {
    await closeVisibleBrowserSession(req.params.sessionId);
    res.json({ ok: true });
  });

  // --- Production Static Client ---
  const clientDistDir = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  return app;
}
