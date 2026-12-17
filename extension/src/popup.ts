import type { ExtensionSettings, ExtractedProductPage, LlmMode } from './types.js';

function sendMsg<T>(msg: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(res as T);
    });
  });
}

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function updateProviderVisibility(mode: LlmMode): void {
  el('ollama-fields').classList.toggle('hidden', mode !== 'ollama');
  el('gemini-fields').classList.toggle('hidden', mode !== 'gemini');
  el('openai-fields').classList.toggle('hidden', mode !== 'openai-compatible');
}

async function loadInitial(): Promise<void> {
  const [settingsRes, cacheRes] = await Promise.all([
    sendMsg<{ ok: boolean; settings: ExtensionSettings }>({ type: 'GET_SETTINGS' }),
    sendMsg<{ ok: boolean; stats: { count: number } }>({ type: 'GET_CACHE_STATS' }),
  ]);

  if (settingsRes.ok) {
    const s = settingsRes.settings;
    el<HTMLInputElement>('maxVerifyCount').value = String(s.maxVerifyCount);
    el<HTMLInputElement>('cacheTtlHours').value = String(s.cacheTtlHours);
    el<HTMLSelectElement>('llmMode').value = s.llmMode;
    el<HTMLInputElement>('ollamaUrl').value = s.ollamaUrl;
    el<HTMLInputElement>('ollamaModel').value = s.ollamaModel;
    el<HTMLInputElement>('geminiApiKey').value = s.geminiApiKey;
    el<HTMLInputElement>('geminiModel').value = s.geminiModel;
    el<HTMLInputElement>('openaiBaseUrl').value = s.openaiBaseUrl;
    el<HTMLInputElement>('openaiApiKey').value = s.openaiApiKey;
    el<HTMLInputElement>('openaiModel').value = s.openaiModel;
    updateProviderVisibility(s.llmMode);
  }

  if (cacheRes.ok) {
    el('cache-count').textContent = String(cacheRes.stats.count);
  }
}

el<HTMLSelectElement>('llmMode').addEventListener('change', (e) => {
  updateProviderVisibility((e.target as HTMLSelectElement).value as LlmMode);
});

el<HTMLFormElement>('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const statusEl = el('save-status');
  statusEl.textContent = 'Saving...';

  const patch: Partial<ExtensionSettings> = {
    maxVerifyCount: Number(el<HTMLInputElement>('maxVerifyCount').value),
    cacheTtlHours: Number(el<HTMLInputElement>('cacheTtlHours').value),
    llmMode: el<HTMLSelectElement>('llmMode').value as LlmMode,
    ollamaUrl: el<HTMLInputElement>('ollamaUrl').value.trim(),
    ollamaModel: el<HTMLInputElement>('ollamaModel').value.trim(),
    geminiApiKey: el<HTMLInputElement>('geminiApiKey').value.trim(),
    geminiModel: el<HTMLInputElement>('geminiModel').value.trim(),
    openaiBaseUrl: el<HTMLInputElement>('openaiBaseUrl').value.trim(),
    openaiApiKey: el<HTMLInputElement>('openaiApiKey').value.trim(),
    openaiModel: el<HTMLInputElement>('openaiModel').value.trim(),
  };

  const res = await sendMsg<{ ok: boolean; error?: string }>({
    type: 'SAVE_SETTINGS',
    settings: patch,
  });
  statusEl.textContent = res.ok ? 'Saved!' : res.error || 'Failed to save';
  setTimeout(() => {
    statusEl.textContent = '';
  }, 2000);
});

el<HTMLButtonElement>('btn-clear-cache').addEventListener('click', async () => {
  await sendMsg({ type: 'CLEAR_CACHE' });
  el('cache-count').textContent = '0';
  el('save-status').textContent = 'Cache cleared.';
});

el<HTMLButtonElement>('btn-inspect').addEventListener('click', async () => {
  const btn = el<HTMLButtonElement>('btn-inspect');
  const box = el('inspect-output');
  btn.disabled = true;
  btn.textContent = 'Scanning...';
  box.classList.remove('hidden');
  box.textContent = 'Reading variants from active tab...';

  try {
    const res = await sendMsg<{ ok: boolean; page?: ExtractedProductPage; error?: string }>({
      type: 'INSPECT_ACTIVE_TAB',
    });
    if (!res.ok || !res.page) {
      box.textContent = res.error || 'Could not inspect this tab.';
      return;
    }

    const p = res.page;
    if (p.status !== 'ok') {
      box.textContent = p.blockReason || 'Page could not be parsed.';
      return;
    }

    box.innerHTML = '';
    const titleEl = document.createElement('div');
    titleEl.style.fontWeight = '600';
    titleEl.style.marginBottom = '6px';
    titleEl.textContent = `${p.store}: ${p.title.slice(0, 90)}`;
    box.appendChild(titleEl);

    if (p.variants.length > 0) {
      const sorted = [...p.variants].sort(
        (a, b) => (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY)
      );
      for (const v of sorted) {
        const row = document.createElement('div');
        row.className = `variant-row${v.inStock ? '' : ' oos'}`;
        const lbl = document.createElement('span');
        lbl.textContent = v.label;
        const price = document.createElement('strong');
        price.style.color = v.inStock ? '#4ade80' : '#64748b';
        price.textContent =
          v.price !== null ? `$${v.price.toFixed(2)}${v.inStock ? '' : ' (OOS)'}` : '—';
        row.append(lbl, price);
        box.appendChild(row);
      }
    } else {
      const row = document.createElement('div');
      row.className = 'variant-row';
      row.innerHTML = `<span>Single listing (${p.condition})</span><strong style="color:#4ade80">${
        p.basePrice !== null ? `$${p.basePrice.toFixed(2)}` : 'No price found'
      }</strong>`;
      box.appendChild(row);
    }

    const cacheRes = await sendMsg<{ ok: boolean; stats: { count: number } }>({
      type: 'GET_CACHE_STATS',
    });
    if (cacheRes.ok) el('cache-count').textContent = String(cacheRes.stats.count);
  } catch (err) {
    box.textContent = (err as Error).message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Scan Variants';
  }
});

void loadInitial();
