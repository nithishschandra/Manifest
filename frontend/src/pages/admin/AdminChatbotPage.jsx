import { useEffect, useState } from 'react'
import { Bot, CheckCircle2, Eye, EyeOff, KeyRound, Play, Trash2 } from 'lucide-react'
import api, { getErrorMessage } from '../../api/client'
import Spinner from '../../components/Spinner'
import { ErrorAlert, Field } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useDocumentTitle from '../../lib/useDocumentTitle'

const PROVIDERS = [
  { value: 'auto', label: 'Auto-detect from API key', placeholder: 'Uses provider default (e.g. gpt-4o-mini, gemini-2.5-flash)' },
  { value: 'openai', label: 'OpenAI', placeholder: 'gpt-4o-mini' },
  { value: 'gemini', label: 'Google Gemini', placeholder: 'gemini-2.5-flash' },
  { value: 'anthropic', label: 'Anthropic Claude', placeholder: 'claude-3-5-haiku-latest' },
  { value: 'groq', label: 'Groq', placeholder: 'llama-3.3-70b-versatile' },
  { value: 'openrouter', label: 'OpenRouter', placeholder: 'openai/gpt-4o-mini' },
  { value: 'custom', label: 'Custom (OpenAI-compatible)', placeholder: 'Enter model ID' },
]

export default function AdminChatbotPage() {
  useDocumentTitle('Admin · Chatbot')
  const { notify } = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState('')
  const [testResult, setTestResult] = useState(null)

  const [config, setConfig] = useState(null)
  const [provider, setProvider] = useState('auto')
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [isEnabled, setIsEnabled] = useState(true)

  function applyConfig(data) {
    setConfig(data)
    setProvider(data.provider || 'auto')
    setApiBaseUrl(data.api_base_url || '')
    setModel(data.model || '')
    setSystemPrompt(data.system_prompt || '')
    setIsEnabled(Boolean(data.is_enabled))
    setApiKey('')
  }

  useEffect(() => {
    api
      .get('/admin/chatbot')
      .then((r) => applyConfig(r.data))
      .catch((e) => setError(getErrorMessage(e, 'Could not load chatbot settings.')))
      .finally(() => setLoading(false))
  }, [])

  async function save(e) {
    e.preventDefault()
    setError('')
    setTestResult(null)
    setSaving(true)
    try {
      const r = await api.put('/admin/chatbot', {
        provider,
        api_key: apiKey.trim() || null,
        api_base_url: apiBaseUrl,
        model,
        system_prompt: systemPrompt,
        is_enabled: isEnabled,
      })
      applyConfig(r.data)
      notify('Chatbot settings saved')
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save chatbot settings.'))
    } finally {
      setSaving(false)
    }
  }

  async function clearKey() {
    setError('')
    setTestResult(null)
    setSaving(true)
    try {
      const r = await api.put('/admin/chatbot', {
        provider,
        clear_api_key: true,
        api_base_url: apiBaseUrl,
        model,
        system_prompt: systemPrompt,
        is_enabled: isEnabled,
      })
      applyConfig(r.data)
      notify('API key removed')
    } catch (err) {
      setError(getErrorMessage(err, 'Could not remove the API key.'))
    } finally {
      setSaving(false)
    }
  }

  async function testConnection() {
    setError('')
    setTestResult(null)
    setTesting(true)
    try {
      if (apiKey.trim()) {
        const saved = await api.put('/admin/chatbot', {
          provider,
          api_key: apiKey.trim(),
          api_base_url: apiBaseUrl,
          model,
          system_prompt: systemPrompt,
          is_enabled: isEnabled,
        })
        applyConfig(saved.data)
      }
      const r = await api.post('/admin/chatbot/test')
      setTestResult(r.data)
      notify('Chatbot connection verified')
    } catch (err) {
      setError(getErrorMessage(err, 'Chatbot connection test failed.'))
    } finally {
      setTesting(false)
    }
  }

  if (loading) return <Spinner />

  const selectedMeta = PROVIDERS.find((p) => p.value === provider) || PROVIDERS[0]

  return (
    <div className="space-y-6">
      <section className="card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-5">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-indigo-500/15 p-2.5 text-brand">
              <Bot size={22} />
            </span>
            <div>
              <h2 className="text-lg font-black">Store Chatbot</h2>
              <p className="mt-1 text-sm text-slate-500">
                Enter any chat AI API key (OpenAI, Gemini, Anthropic, Groq, OpenRouter, or custom OpenAI-compatible) so customers can chat on the store.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {config?.has_api_key ? (
              <span className="badge badge-green">API key saved ({config.detected_provider})</span>
            ) : (
              <span className="badge badge-amber">No API key</span>
            )}
            <span className={`badge ${isEnabled ? 'badge-blue' : 'badge-slate'}`}>
              {isEnabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>
        </div>

        <div className="mt-5">
          <ErrorAlert message={error} />
        </div>

        {testResult && (
          <div className="alert alert-success mt-4 flex items-start gap-3">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
            <div className="text-sm">
              <p className="font-bold">
                Connected ({testResult.provider} · {testResult.model})
              </p>
              <p className="mt-1 opacity-90">{testResult.reply}</p>
            </div>
          </div>
        )}

        <form onSubmit={save} className="mt-5 space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="API Key">
              <div className="relative flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="absolute left-3 top-3 text-slate-400" size={16} />
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={config?.has_api_key ? `Saved: ${config.masked_api_key} (enter new key to replace)` : 'Paste any chat API key (sk-..., AIza..., gsk_...)'}
                    autoComplete="new-password"
                    className="field field-with-icon pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="absolute right-2.5 top-2.5 rounded p-1 text-slate-400 hover:text-white"
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  >
                    {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {config?.has_api_key && (
                  <button
                    type="button"
                    onClick={clearKey}
                    disabled={saving}
                    className="danger-btn shrink-0"
                    title="Remove saved API key"
                  >
                    <Trash2 size={15} />
                    Remove
                  </button>
                )}
              </div>
              <span className="mt-1.5 block text-xs text-slate-500">
                Stored securely on the server and never exposed to customers.
              </span>
            </Field>

            <Field label="Provider">
              <select
                className="field"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
              >
                {PROVIDERS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </Field>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Model (optional)">
              <input
                type="text"
                className="field"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={selectedMeta.placeholder}
              />
            </Field>

            <Field label="Custom API Base URL (optional)">
              <input
                type="url"
                className="field"
                value={apiBaseUrl}
                onChange={(e) => setApiBaseUrl(e.target.value)}
                placeholder={provider === 'custom' ? 'https://your-endpoint.example.com/v1' : 'Leave blank to use provider default'}
              />
            </Field>
          </div>

          <Field label="Assistant instructions (optional)">
            <textarea
              rows={3}
              className="field"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="You are Shoply's helpful shopping assistant. Answer questions concisely about products, pricing, stock availability, orders, and Chennai delivery."
            />
          </Field>

          <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3.5">
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#635bff]"
            />
            <div>
              <span className="block text-sm font-semibold">Enable customer chatbot</span>
              <span className="block text-xs text-slate-500">
                Shows the chat assistant widget to shoppers across the storefront.
              </span>
            </div>
          </label>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button type="submit" className="primary" disabled={saving || testing}>
              {saving ? 'Saving...' : 'Save settings'}
            </button>
            <button
              type="button"
              onClick={testConnection}
              className="secondary"
              disabled={saving || testing || (!config?.has_api_key && !apiKey.trim())}
            >
              <Play size={15} />
              {testing ? 'Testing...' : 'Test connection'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
