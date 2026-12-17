import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ExtractedPage,
  QuerySpec,
  SearchHistoryItem,
  SearchRun,
  VerifiedResult,
} from '../shared/types.js';

export class AppDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS url_cache (
        canonical_url TEXT PRIMARY KEY,
        raw_url TEXT NOT NULL,
        extracted_json TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS search_runs (
        id TEXT PRIMARY KEY,
        query TEXT NOT NULL,
        spec_json TEXT NOT NULL,
        manual_urls_json TEXT NOT NULL,
        status TEXT NOT NULL,
        total_candidates INTEGER NOT NULL DEFAULT 0,
        processed_candidates INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS search_results (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        canonical_url TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES search_runs(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_search_results_run_id ON search_results(run_id);
      CREATE INDEX IF NOT EXISTS idx_search_runs_created_at ON search_runs(created_at DESC);
    `);
  }

  close(): void {
    this.db.close();
  }

  // --- Settings ---
  getAllSettings(): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string;
      value: string;
    }>;
    const out: Record<string, string> = {};
    for (const row of rows) {
      out[row.key] = row.value;
    }
    return out;
  }

  setSettings(entries: Record<string, string>): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    for (const [k, v] of Object.entries(entries)) {
      stmt.run(k, v, now);
    }
  }

  // --- URL Extraction Cache ---
  getCachedExtraction(canonicalUrl: string, ttlHours: number): ExtractedPage | null {
    const row = this.db
      .prepare('SELECT extracted_json, fetched_at FROM url_cache WHERE canonical_url = ?')
      .get(canonicalUrl) as { extracted_json: string; fetched_at: string } | undefined;

    if (!row) return null;
    if (ttlHours > 0) {
      const ageMs = Date.now() - new Date(row.fetched_at).getTime();
      if (ageMs > ttlHours * 3600 * 1000) {
        return null;
      }
    }
    try {
      return JSON.parse(row.extracted_json) as ExtractedPage;
    } catch {
      return null;
    }
  }

  getCachedExtractionAnyAge(canonicalUrl: string): ExtractedPage | null {
    const row = this.db
      .prepare('SELECT extracted_json FROM url_cache WHERE canonical_url = ?')
      .get(canonicalUrl) as { extracted_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.extracted_json) as ExtractedPage;
    } catch {
      return null;
    }
  }

  saveCachedExtraction(canonicalUrl: string, rawUrl: string, page: ExtractedPage): void {
    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO url_cache (canonical_url, raw_url, extracted_json, fetched_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(canonical_url) DO UPDATE SET
          raw_url = excluded.raw_url,
          extracted_json = excluded.extracted_json,
          fetched_at = excluded.fetched_at
      `)
      .run(canonicalUrl, rawUrl, JSON.stringify(page), now);
  }

  clearUrlCache(): void {
    this.db.exec('DELETE FROM url_cache');
  }

  // --- Search Runs ---
  createSearchRun(run: SearchRun): void {
    this.db
      .prepare(`
        INSERT INTO search_runs (
          id, query, spec_json, manual_urls_json, status,
          total_candidates, processed_candidates, error, created_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        run.id,
        run.query,
        JSON.stringify(run.spec),
        JSON.stringify(run.manualUrls),
        run.status,
        run.totalCandidates,
        run.processedCandidates,
        run.error ?? null,
        run.createdAt,
        run.completedAt
      );
  }

  updateSearchRun(
    id: string,
    patch: Partial<{
      spec: QuerySpec;
      status: SearchRun['status'];
      totalCandidates: number;
      processedCandidates: number;
      error: string | null;
      completedAt: string | null;
    }>
  ): void {
    const sets: string[] = [];
    const params: Array<string | number | null> = [];

    if (patch.spec !== undefined) {
      sets.push('spec_json = ?');
      params.push(JSON.stringify(patch.spec));
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.totalCandidates !== undefined) {
      sets.push('total_candidates = ?');
      params.push(patch.totalCandidates);
    }
    if (patch.processedCandidates !== undefined) {
      sets.push('processed_candidates = ?');
      params.push(patch.processedCandidates);
    }
    if (patch.error !== undefined) {
      sets.push('error = ?');
      params.push(patch.error);
    }
    if (patch.completedAt !== undefined) {
      sets.push('completed_at = ?');
      params.push(patch.completedAt);
    }

    if (sets.length === 0) return;
    params.push(id);
    this.db.prepare(`UPDATE search_runs SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }

  upsertSearchResult(runId: string, result: VerifiedResult): void {
    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO search_results (id, run_id, canonical_url, result_json, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          canonical_url = excluded.canonical_url,
          result_json = excluded.result_json
      `)
      .run(result.id, runId, result.canonicalUrl, JSON.stringify(result), now);
  }

  replaceSearchResults(runId: string, results: VerifiedResult[]): void {
    this.db.prepare('DELETE FROM search_results WHERE run_id = ?').run(runId);
    for (const r of results) {
      this.upsertSearchResult(runId, r);
    }
  }

  getSearchRun(id: string): SearchRun | null {
    const row = this.db
      .prepare(`
        SELECT id, query, spec_json, manual_urls_json, status,
               total_candidates, processed_candidates, error, created_at, completed_at
        FROM search_runs WHERE id = ?
      `)
      .get(id) as
      | {
          id: string;
          query: string;
          spec_json: string;
          manual_urls_json: string;
          status: SearchRun['status'];
          total_candidates: number;
          processed_candidates: number;
          error: string | null;
          created_at: string;
          completed_at: string | null;
        }
      | undefined;

    if (!row) return null;

    const resultRows = this.db
      .prepare('SELECT result_json FROM search_results WHERE run_id = ? ORDER BY created_at ASC')
      .all(id) as Array<{ result_json: string }>;

    const results: VerifiedResult[] = [];
    for (const r of resultRows) {
      try {
        results.push(JSON.parse(r.result_json) as VerifiedResult);
      } catch {
        // skip malformed
      }
    }

    return {
      id: row.id,
      query: row.query,
      spec: JSON.parse(row.spec_json) as QuerySpec,
      manualUrls: JSON.parse(row.manual_urls_json) as string[],
      status: row.status,
      totalCandidates: row.total_candidates,
      processedCandidates: row.processed_candidates,
      results,
      createdAt: row.created_at,
      completedAt: row.completed_at,
      ...(row.error ? { error: row.error } : {}),
    };
  }

  listSearchHistory(limit = 30): SearchHistoryItem[] {
    const runs = this.db
      .prepare(`
        SELECT id, query, status, total_candidates, created_at
        FROM search_runs
        ORDER BY created_at DESC
        LIMIT ?
      `)
      .all(limit) as Array<{
      id: string;
      query: string;
      status: SearchRun['status'];
      total_candidates: number;
      created_at: string;
    }>;

    const getResults = this.db.prepare('SELECT result_json FROM search_results WHERE run_id = ?');

    return runs.map((run) => {
      const rows = getResults.all(run.id) as Array<{ result_json: string }>;
      let verifiedCount = 0;
      let rejectedCount = 0;
      let unverifiedCount = 0;
      let lowestPrice: number | null = null;
      let currency = 'USD';

      for (const r of rows) {
        try {
          const item = JSON.parse(r.result_json) as VerifiedResult;
          if (item.bucket === 'verified') {
            verifiedCount++;
            if (item.verifiedTotalPrice !== null) {
              if (lowestPrice === null || item.verifiedTotalPrice < lowestPrice) {
                lowestPrice = item.verifiedTotalPrice;
                currency = item.currency || 'USD';
              }
            }
          } else if (item.bucket === 'rejected') {
            rejectedCount++;
          } else {
            unverifiedCount++;
          }
        } catch {
          // ignore
        }
      }

      return {
        id: run.id,
        query: run.query,
        status: run.status,
        totalCandidates: run.total_candidates,
        verifiedCount,
        rejectedCount,
        unverifiedCount,
        lowestPrice,
        currency,
        createdAt: run.created_at,
      };
    });
  }

  deleteSearchRun(id: string): void {
    this.db.prepare('DELETE FROM search_runs WHERE id = ?').run(id);
  }
}
