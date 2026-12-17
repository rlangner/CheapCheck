import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { VisibleBrowserSessionInfo } from '../../shared/types.js';

let headlessBrowser: Browser | null = null;
let launchingPromise: Promise<Browser> | null = null;

interface VisibleSession {
  id: string;
  url: string;
  runId?: string;
  resultId?: string;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  status: VisibleBrowserSessionInfo['status'];
}

const visibleSessions = new Map<string, VisibleSession>();

export function resolveChromiumExecutablePath(): string | undefined {
  if (process.env.CHROMIUM_EXECUTABLE_PATH && fs.existsSync(process.env.CHROMIUM_EXECUTABLE_PATH)) {
    return process.env.CHROMIUM_EXECUTABLE_PATH;
  }
  const candidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/snap/bin/chromium',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

export async function getHeadlessBrowser(): Promise<Browser> {
  if (headlessBrowser && headlessBrowser.isConnected()) {
    return headlessBrowser;
  }
  if (launchingPromise) {
    return launchingPromise;
  }

  launchingPromise = (async () => {
    const executablePath = resolveChromiumExecutablePath();
    try {
      const browser = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      headlessBrowser = browser;
      browser.on('disconnected', () => {
        headlessBrowser = null;
      });
      return browser;
    } finally {
      launchingPromise = null;
    }
  })();

  return launchingPromise;
}

export async function withHeadlessPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const browser = await getHeadlessBrowser();
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();
  try {
    return await fn(page);
  } finally {
    await context.close().catch(() => {});
  }
}

export async function closeAllBrowsers(): Promise<void> {
  for (const session of visibleSessions.values()) {
    await session.browser.close().catch(() => {});
  }
  visibleSessions.clear();
  if (headlessBrowser) {
    await headlessBrowser.close().catch(() => {});
    headlessBrowser = null;
  }
}

/**
 * Opens a user-visible headed Chromium window so the user can inspect a blocked/CAPTCHA/login
 * page themselves and then trigger a DOM capture from the web UI.
 */
export async function openVisibleBrowserSession(
  url: string,
  runId?: string,
  resultId?: string
): Promise<VisibleBrowserSessionInfo> {
  const executablePath = resolveChromiumExecutablePath();
  const browser = await chromium.launch({
    headless: false,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox'],
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    locale: 'en-US',
  });
  const page = await context.newPage();
  const id = crypto.randomUUID();

  const session: VisibleSession = {
    id,
    url,
    runId,
    resultId,
    browser,
    context,
    page,
    status: 'open',
  };
  visibleSessions.set(id, session);

  browser.on('disconnected', () => {
    const existing = visibleSessions.get(id);
    if (existing) {
      existing.status = 'closed';
      visibleSessions.delete(id);
    }
  });

  // Navigate without throwing if page takes time or redirects
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});

  return {
    sessionId: id,
    url,
    runId,
    resultId,
    status: 'open',
    message:
      'Browser window opened. Complete any verification or select the desired variant in the browser, then click "Capture Page" here.',
  };
}

export async function readVisibleBrowserSession(sessionId: string): Promise<{
  session: VisibleSession;
  html: string;
  finalUrl: string;
  pageTitle: string;
  runParams: unknown;
}> {
  const session = visibleSessions.get(sessionId);
  if (!session || !session.browser.isConnected()) {
    throw new Error('Visible browser session is no longer open.');
  }

  const finalUrl = session.page.url();
  const pageTitle = await session.page.title().catch(() => '');
  const html = await session.page.content();
  const runParams = await session.page
    .evaluate(() => (window as unknown as Record<string, unknown>).runParams ?? null)
    .catch(() => null);

  return { session, html, finalUrl, pageTitle, runParams };
}

export async function closeVisibleBrowserSession(sessionId: string): Promise<void> {
  const session = visibleSessions.get(sessionId);
  if (!session) return;
  visibleSessions.delete(sessionId);
  await session.browser.close().catch(() => {});
}
