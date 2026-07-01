/**
 * AIProvidersTab — Settings > AI Providers.
 * Lets a user add/test/remove their own BYOK provider credentials and see basic usage stats.
 */
import { useState, useEffect, useCallback } from 'react';
import {
  KeyRound, Plus, Trash2, CheckCircle2, XCircle, Loader2, Save, PlugZap, BarChart3,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  listProviders, addProvider, testProvider, removeProvider, getUsageStatistics,
} from '../api/providersApi';

const PROVIDERS = [
  { value: 'openai',       label: 'OpenAI' },
  { value: 'azure_openai', label: 'Azure OpenAI' },
  { value: 'anthropic',    label: 'Anthropic' },
  { value: 'gemini',       label: 'Google Gemini' },
  { value: 'bedrock',      label: 'AWS Bedrock' },
  { value: 'openrouter',   label: 'OpenRouter' },
  { value: 'custom',       label: 'Custom OpenAI-Compatible' },
];

const emptyForm = {
  provider: 'openai',
  label: '',
  api_key: '',
  secret_key: '',
  base_url: '',
  model_name: '',
  organization_id: '',
  deployment_name: '',
  region: '',
  api_version: '',
};

function StatusBadge({ status }) {
  if (status === 'success') {
    return <span className="flex items-center gap-1 text-xs text-green-600"><CheckCircle2 size={13} /> Connected</span>;
  }
  if (status === 'failed') {
    return <span className="flex items-center gap-1 text-xs text-red-600"><XCircle size={13} /> Failed</span>;
  }
  return <span className="text-xs text-gray-400">Not tested</span>;
}

function ProviderCard({ row, onTest, onRemove, testingId }) {
  const testing = testingId === row.id;
  return (
    <div className="flex items-center justify-between p-4 bg-white border border-gray-200 rounded-2xl">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-gray-900">{row.label}</span>
          <span className="px-2 py-0.5 rounded-full bg-gray-100 text-xs text-gray-600">
            {PROVIDERS.find(p => p.value === row.provider)?.label || row.provider}
          </span>
        </div>
        <p className="text-xs text-gray-500 mt-1">
          {row.model_name} &middot; {row.masked_key}
        </p>
        <div className="mt-1 flex items-center gap-3">
          <StatusBadge status={row.last_test_status} />
          {row.last_used_at && (
            <span className="text-xs text-gray-400">Last used {new Date(row.last_used_at).toLocaleString()}</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        <button
          onClick={() => onTest(row.id)}
          disabled={testing}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors disabled:opacity-50"
        >
          {testing ? <Loader2 size={12} className="animate-spin" /> : <PlugZap size={12} />}
          Test
        </button>
        <button
          onClick={() => onRemove(row.id)}
          className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
          title="Remove"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

function AddProviderForm({ onAdded }) {
  const [form, setForm] = useState(emptyForm);
  const [testResult, setTestResult] = useState(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  const isBedrock = form.provider === 'bedrock';
  const isAzure = form.provider === 'azure_openai';
  const isCustom = form.provider === 'custom';
  const isOpenAI = form.provider === 'openai';

  const buildPayload = () => ({
    provider: form.provider,
    label: form.label || PROVIDERS.find(p => p.value === form.provider)?.label,
    api_key: form.api_key,
    secret_key: isBedrock ? form.secret_key : undefined,
    base_url: (isAzure || isCustom) ? form.base_url : undefined,
    model_name: form.model_name,
    organization_id: isOpenAI ? form.organization_id : undefined,
    deployment_name: isAzure ? form.deployment_name : undefined,
    region: (isAzure || isBedrock) ? form.region : undefined,
    api_version: isAzure ? form.api_version : undefined,
  });

  const handleTest = async () => {
    if (!form.api_key || !form.model_name) {
      toast.error('API key and model name are required to test');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testProvider(buildPayload());
      setTestResult(result);
      if (result.success) toast.success('Connection successful');
      else toast.error(result.message || 'Connection failed');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Test failed');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!form.label || !form.api_key || !form.model_name) {
      toast.error('Label, API key, and model name are required');
      return;
    }
    if (isBedrock && !form.secret_key) {
      toast.error('Bedrock requires a secret access key');
      return;
    }
    setSaving(true);
    try {
      await addProvider(buildPayload());
      toast.success('Provider added');
      setForm(emptyForm);
      setTestResult(null);
      onAdded();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to add provider');
    } finally {
      setSaving(false);
    }
  };

  const inputCls = "w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400";

  return (
    <div className="p-5 bg-gray-50 rounded-2xl border border-gray-100 space-y-4">
      <div>
        <label className="text-sm font-medium text-gray-700 block mb-1">Provider</label>
        <select value={form.provider} onChange={set('provider')} className={inputCls}>
          {PROVIDERS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="text-sm font-medium text-gray-700 block mb-1">Provider Name</label>
          <input value={form.label} onChange={set('label')} placeholder="e.g. My OpenAI Key" className={inputCls} />
        </div>
        <div>
          <label className="text-sm font-medium text-gray-700 block mb-1">Model Name</label>
          <input value={form.model_name} onChange={set('model_name')} placeholder="e.g. gpt-4o-mini" className={inputCls} />
        </div>

        <div>
          <label className="text-sm font-medium text-gray-700 block mb-1">
            {isBedrock ? 'Access Key ID' : 'API Key'}
          </label>
          <input type="password" value={form.api_key} onChange={set('api_key')} placeholder="sk-..." className={inputCls} />
        </div>

        {isBedrock && (
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">Secret Access Key</label>
            <input type="password" value={form.secret_key} onChange={set('secret_key')} className={inputCls} />
          </div>
        )}

        {isOpenAI && (
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">Organization ID (optional)</label>
            <input value={form.organization_id} onChange={set('organization_id')} className={inputCls} />
          </div>
        )}

        {(isAzure || isCustom) && (
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">Base URL</label>
            <input value={form.base_url} onChange={set('base_url')} placeholder="https://..." className={inputCls} />
          </div>
        )}

        {isAzure && (
          <>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1">Deployment Name</label>
              <input value={form.deployment_name} onChange={set('deployment_name')} className={inputCls} />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1">API Version</label>
              <input value={form.api_version} onChange={set('api_version')} placeholder="2024-06-01" className={inputCls} />
            </div>
          </>
        )}

        {(isAzure || isBedrock) && (
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">Region</label>
            <input value={form.region} onChange={set('region')} placeholder={isBedrock ? 'us-east-1' : ''} className={inputCls} />
          </div>
        )}
      </div>

      {isBedrock && (
        <p className="text-xs text-gray-500">
          Only Anthropic Claude models on Bedrock are supported (e.g. anthropic.claude-3-5-sonnet...).
          Titan/Llama and other Bedrock model families are not supported yet.
        </p>
      )}

      {testResult && (
        <div className={`p-3 rounded-xl text-sm ${testResult.success ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
          {testResult.success ? (
            <>✓ Connection Successful — Model: {testResult.model} · Response Time: {testResult.response_time_ms}ms</>
          ) : (
            <>✗ {testResult.message}</>
          )}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          onClick={handleTest}
          disabled={testing}
          className="flex items-center gap-2 px-4 py-2.5 bg-white border border-gray-200 hover:bg-gray-50 disabled:opacity-50 text-sm font-medium text-gray-700 rounded-xl transition"
        >
          {testing ? <Loader2 size={15} className="animate-spin" /> : <PlugZap size={15} />}
          Test Connection
        </button>
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition"
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
          Save
        </button>
      </div>
    </div>
  );
}

export default function AIProvidersTab() {
  const [keys, setKeys] = useState([]);
  const [usage, setUsage] = useState([]);
  const [loading, setLoading] = useState(true);
  const [testingId, setTestingId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const [keysRes, usageRes] = await Promise.all([listProviders(), getUsageStatistics()]);
      setKeys(keysRes.keys || []);
      setUsage(usageRes.usage || []);
    } catch {
      toast.error('Failed to load providers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const handleTest = async (id) => {
    setTestingId(id);
    try {
      const result = await testProvider({ id });
      if (result.success) toast.success('Connection successful');
      else toast.error(result.message || 'Connection failed');
      await refresh();
    } catch {
      toast.error('Test failed');
    } finally {
      setTestingId(null);
    }
  };

  const handleRemove = async (id) => {
    try {
      await removeProvider(id);
      toast.success('Provider removed');
      await refresh();
    } catch {
      toast.error('Failed to remove provider');
    }
  };

  return (
    <div className="space-y-8">
      <section>
        <h3 className="text-base font-semibold text-gray-900 mb-1 flex items-center gap-2">
          <KeyRound size={16} className="text-indigo-500" /> Connected Providers
        </h3>
        <p className="text-sm text-gray-500 mb-4">
          Bring your own API key to chat using your preferred AI provider and model.
        </p>
        {loading ? (
          <div className="flex justify-center py-6"><Loader2 className="animate-spin text-gray-400" /></div>
        ) : keys.length === 0 ? (
          <p className="text-sm text-gray-400 italic py-2">No providers connected yet.</p>
        ) : (
          <div className="space-y-2">
            {keys.map(row => (
              <ProviderCard key={row.id} row={row} onTest={handleTest} onRemove={handleRemove} testingId={testingId} />
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="text-base font-semibold text-gray-900 mb-1 flex items-center gap-2">
          <Plus size={16} className="text-indigo-500" /> Add Your Own AI API
        </h3>
        <p className="text-sm text-gray-500 mb-4">Connect a new provider credential.</p>
        <AddProviderForm onAdded={refresh} />
      </section>

      {usage.length > 0 && (
        <section>
          <h3 className="text-base font-semibold text-gray-900 mb-1 flex items-center gap-2">
            <BarChart3 size={16} className="text-indigo-500" /> My AI Usage
          </h3>
          <div className="overflow-hidden rounded-2xl border border-gray-200">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                <tr>
                  <th className="text-left px-4 py-2">Provider</th>
                  <th className="text-left px-4 py-2">Requests</th>
                  <th className="text-left px-4 py-2">Tokens</th>
                  <th className="text-left px-4 py-2">Last Used</th>
                </tr>
              </thead>
              <tbody>
                {usage.map(u => (
                  <tr key={u.provider} className="border-t border-gray-100">
                    <td className="px-4 py-2 text-gray-900">{u.provider}</td>
                    <td className="px-4 py-2 text-gray-600">{u.requests}</td>
                    <td className="px-4 py-2 text-gray-600">{(u.prompt_tokens + u.completion_tokens).toLocaleString()}</td>
                    <td className="px-4 py-2 text-gray-500">{u.last_used_at ? new Date(u.last_used_at).toLocaleString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
