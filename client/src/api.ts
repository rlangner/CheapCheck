import type {
  PublicAppSettings,
  QuerySpec,
  SearchHistoryItem,
  SearchRun,
  StreamEvent,
  VerifiedResult,
  VisibleBrowserSessionInfo,
} from '../../shared/types.js';

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function fetchSettings(): Promise<PublicAppSettings> {
  return jsonRequest<PublicAppSettings>('/api/settings');
}

export function saveSettings(payload: Record<string, unknown>): Promise<PublicAppSettings> {
  return jsonRequest<PublicAppSettings>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function clearUrlCache(): Promise<{ ok: boolean }> {
  return jsonRequest<{ ok: boolean }>('/api/cache/clear', { method: 'POST' });
}

export async function fetchSearchHistory(): Promise<SearchHistoryItem[]> {
  const res = await jsonRequest<{ searches: SearchHistoryItem[] }>('/api/searches');
  return res.searches;
}

export async function fetchSearchRun(id: string): Promise<SearchRun> {
  const res = await jsonRequest<{ run: SearchRun }>(`/api/searches/${encodeURIComponent(id)}`);
  return res.run;
}

export function deleteSearchRun(id: string): Promise<{ ok: boolean }> {
  return jsonRequest<{ ok: boolean }>(`/api/searches/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function createSearchRun(payload: {
  query: string;
  manualUrls?: string[];
  spec?: QuerySpec;
  forceRefresh?: boolean;
}): Promise<SearchRun> {
  const res = await jsonRequest<{ run: SearchRun }>('/api/searches', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.run;
}

export function subscribeToRunStream(
  runId: string,
  onEvent: (event: StreamEvent) => void,
  onError?: () => void
): () => void {
  const es = new EventSource(`/api/searches/${encodeURIComponent(runId)}/stream`);
  es.onmessage = (msg) => {
    try {
      const event = JSON.parse(msg.data) as StreamEvent;
      onEvent(event);
      if (event.type === 'run_completed' || event.type === 'run_error') {
        es.close();
      }
    } catch {
      // ignore malformed event
    }
  };
  es.onerror = () => {
    es.close();
    onError?.();
  };
  return () => es.close();
}

export async function refilterRun(runId: string, spec: QuerySpec): Promise<SearchRun> {
  const res = await jsonRequest<{ run: SearchRun }>(
    `/api/searches/${encodeURIComponent(runId)}/refilter`,
    {
      method: 'POST',
      body: JSON.stringify({ spec }),
    }
  );
  return res.run;
}

export async function refreshResult(runId: string, resultId: string): Promise<VerifiedResult> {
  const res = await jsonRequest<{ result: VerifiedResult }>(
    `/api/searches/${encodeURIComponent(runId)}/results/${encodeURIComponent(resultId)}/refresh`,
    { method: 'POST' }
  );
  return res.result;
}

export async function openVisibleBrowser(payload: {
  url: string;
  runId?: string;
  resultId?: string;
}): Promise<VisibleBrowserSessionInfo> {
  const res = await jsonRequest<{ session: VisibleBrowserSessionInfo }>('/api/browser/open', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.session;
}

export async function captureVisibleBrowser(
  sessionId: string
): Promise<{ result: VerifiedResult }> {
  return jsonRequest<{ result: VerifiedResult }>(
    `/api/browser/${encodeURIComponent(sessionId)}/capture`,
    { method: 'POST' }
  );
}

export function closeVisibleBrowser(sessionId: string): Promise<{ ok: boolean }> {
  return jsonRequest<{ ok: boolean }>(`/api/browser/${encodeURIComponent(sessionId)}/close`, {
    method: 'POST',
  });
}
