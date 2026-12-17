import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { PublicAppSettings } from '../../../shared/types.js';

interface SettingsModalProps {
  settings: PublicAppSettings;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
  onClearCache: () => Promise<void>;
}

export function SettingsModal({
  settings,
  onClose,
  onSave,
  onClearCache,
}: SettingsModalProps) {
  const [llmProvider, setLlmProvider] = useState(settings.llmProvider);
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState(settings.geminiModel);
  const [openaiBaseUrl, setOpenaiBaseUrl] = useState(settings.openaiBaseUrl);
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [openaiModel, setOpenaiModel] = useState(settings.openaiModel);

  const [searchProvider, setSearchProvider] = useState(settings.searchProvider);
  const [serperApiKey, setSerperApiKey] = useState('');
  const [serpapiApiKey, setSerpapiApiKey] = useState('');

  const [maxCandidates, setMaxCandidates] = useState(settings.maxCandidates);
  const [concurrency, setConcurrency] = useState(settings.concurrency);
  const [cacheTtlHours, setCacheTtlHours] = useState(settings.cacheTtlHours);
  const [country, setCountry] = useState(settings.country);
  const [currency, setCurrency] = useState(settings.currency);

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      const payload: Record<string, unknown> = {
        llmProvider,
        geminiModel,
        openaiBaseUrl,
        openaiModel,
        searchProvider,
        maxCandidates,
        concurrency,
        cacheTtlHours,
        country,
        currency,
      };
      if (geminiApiKey.trim()) payload.geminiApiKey = geminiApiKey.trim();
      if (openaiApiKey.trim()) payload.openaiApiKey = openaiApiKey.trim();
      if (serperApiKey.trim()) payload.serperApiKey = serperApiKey.trim();
      if (serpapiApiKey.trim()) payload.serpapiApiKey = serpapiApiKey.trim();

      await onSave(payload);
      onClose();
    } catch (err) {
      setStatusMsg((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    await onClearCache();
    setStatusMsg('URL verification cache cleared.');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="section-header" style={{ marginBottom: 16 }}>
          <h2 className="section-title">Settings</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {statusMsg && <div className="alert-warn">{statusMsg}</div>}

        <form onSubmit={handleSubmit}>
          <h3 style={{ fontSize: 13, color: 'var(--muted)', margin: '0 0 10px' }}>
            Search Discovery
          </h3>
          <div className="form-grid">
            <div className="form-field">
              <label>Search Provider</label>
              <select
                value={searchProvider}
                onChange={(e) => setSearchProvider(e.target.value as 'serper' | 'serpapi')}
              >
                <option value="serper">Serper.dev (Google Shopping + Web)</option>
                <option value="serpapi">SerpAPI (Google Shopping + Web)</option>
              </select>
            </div>
            <div className="form-field">
              <label>
                {searchProvider === 'serper' ? 'Serper API Key' : 'SerpAPI Key'}{' '}
                {searchProvider === 'serper' && settings.hasSerperApiKey
                  ? `(${settings.serperApiKeyPreview})`
                  : searchProvider === 'serpapi' && settings.hasSerpapiApiKey
                    ? `(${settings.serpapiApiKeyPreview})`
                    : '(not set)'}
              </label>
              <input
                type="password"
                placeholder="Leave blank to keep current key"
                value={searchProvider === 'serper' ? serperApiKey : serpapiApiKey}
                onChange={(e) =>
                  searchProvider === 'serper'
                    ? setSerperApiKey(e.target.value)
                    : setSerpapiApiKey(e.target.value)
                }
              />
            </div>
          </div>

          <h3 style={{ fontSize: 13, color: 'var(--muted)', margin: '12px 0 10px' }}>
            LLM Variant Verifier
          </h3>
          <div className="form-grid">
            <div className="form-field">
              <label>LLM Provider</label>
              <select
                value={llmProvider}
                onChange={(e) => setLlmProvider(e.target.value as 'gemini' | 'openai-compatible')}
              >
                <option value="gemini">Gemini (Default)</option>
                <option value="openai-compatible">OpenAI-Compatible (OpenAI / OpenRouter / Ollama)</option>
              </select>
            </div>
            {llmProvider === 'gemini' ? (
              <div className="form-field">
                <label>Gemini Model</label>
                <input value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)} />
              </div>
            ) : (
              <div className="form-field">
                <label>Model Name</label>
                <input value={openaiModel} onChange={(e) => setOpenaiModel(e.target.value)} />
              </div>
            )}
          </div>

          {llmProvider === 'gemini' ? (
            <div className="form-field">
              <label>
                Gemini API Key{' '}
                {settings.hasGeminiApiKey ? `(${settings.geminiApiKeyPreview})` : '(not set — heuristic fallback active)'}
              </label>
              <input
                type="password"
                placeholder="Leave blank to keep current key"
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
              />
            </div>
          ) : (
            <div className="form-grid">
              <div className="form-field">
                <label>Base URL</label>
                <input
                  value={openaiBaseUrl}
                  onChange={(e) => setOpenaiBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1 or http://localhost:11434/v1"
                />
              </div>
              <div className="form-field">
                <label>
                  API Key{' '}
                  {settings.hasOpenaiApiKey ? `(${settings.openaiApiKeyPreview})` : '(optional for Ollama)'}
                </label>
                <input
                  type="password"
                  placeholder="Leave blank to keep current key"
                  value={openaiApiKey}
                  onChange={(e) => setOpenaiApiKey(e.target.value)}
                />
              </div>
            </div>
          )}

          <h3 style={{ fontSize: 13, color: 'var(--muted)', margin: '12px 0 10px' }}>
            Runtime & Cache Defaults
          </h3>
          <div className="form-grid">
            <div className="form-field">
              <label>Max Candidates per Search (1–50)</label>
              <input
                type="number"
                min={1}
                max={50}
                value={maxCandidates}
                onChange={(e) => setMaxCandidates(Number(e.target.value))}
              />
            </div>
            <div className="form-field">
              <label>Concurrency (1–8)</label>
              <input
                type="number"
                min={1}
                max={8}
                value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value))}
              />
            </div>
            <div className="form-field">
              <label>URL Cache TTL (hours, 0 = disabled)</label>
              <input
                type="number"
                min={0}
                max={168}
                value={cacheTtlHours}
                onChange={(e) => setCacheTtlHours(Number(e.target.value))}
              />
            </div>
            <div className="form-field">
              <label>Region / Currency</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  style={{ width: 70 }}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="us"
                />
                <input
                  style={{ flex: 1 }}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  placeholder="USD"
                />
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: 18,
              paddingTop: 14,
              borderTop: '1px solid var(--border)',
            }}
          >
            <button type="button" className="btn btn-danger btn-sm" onClick={handleClearCache}>
              <Trash2 size={13} />
              Clear URL Cache
            </button>

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
