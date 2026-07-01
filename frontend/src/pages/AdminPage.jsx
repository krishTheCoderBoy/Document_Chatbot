/**
 * AdminPage — visible only to is_admin users.
 * Tabs: Users | Analytics | Settings
 */
import { useState, useEffect } from 'react';
import {
  ShieldCheck, ArrowLeft, Users, BarChart2, Settings,
  Loader2, TrendingUp, MessageSquare, Bot, Activity,
  ToggleLeft, ToggleRight, UserCheck, UserX, RefreshCw,
  Save,
} from 'lucide-react';
import {
  listUsers, toggleAdmin, toggleActive,
  getAnalytics, getAdminSettings, updateAdminSettings,
} from '../api/adminApi';
import { getFeedbackAnalytics } from '../api/feedbackApi';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';

// ─── Stat card ────────────────────────────────────────────────────────────────

function StatCard({ label, value, icon: Icon, color }) {
  return (
    <div className={`bg-white rounded-2xl border border-gray-100 shadow-sm p-5 flex items-center gap-4`}>
      <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${color}`}>
        <Icon size={22} className="text-white" />
      </div>
      <div>
        <p className="text-2xl font-bold text-gray-900">{value ?? '—'}</p>
        <p className="text-sm text-gray-500">{label}</p>
      </div>
    </div>
  );
}

// ─── Users tab ────────────────────────────────────────────────────────────────

function UsersTab() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const fetch = async () => {
    setLoading(true);
    try {
      const d = await listUsers();
      setUsers(d.users || []);
    } catch { toast.error('Failed to load users'); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetch(); }, []);

  const handleToggleAdmin = async (userId) => {
    try {
      const res = await toggleAdmin(userId);
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, is_admin: res.is_admin } : u));
      toast.success('Admin status updated');
    } catch (e) { toast.error(e.response?.data?.detail || 'Failed'); }
  };

  const handleToggleActive = async (userId) => {
    try {
      const res = await toggleActive(userId);
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, is_active: res.is_active } : u));
      toast.success('Status updated');
    } catch (e) { toast.error(e.response?.data?.detail || 'Failed'); }
  };

  const filtered = users.filter(u =>
    u.username.toLowerCase().includes(search.toLowerCase()) ||
    u.email.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <div className="flex-1 flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-2.5 focus-within:border-indigo-400 transition">
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search users by name or email…"
            className="flex-1 text-sm focus:outline-none bg-transparent text-gray-700"
          />
        </div>
        <button onClick={fetch} className="p-2.5 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition" title="Refresh">
          <RefreshCw size={16} className="text-gray-500" />
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 size={24} className="animate-spin text-indigo-400" />
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-100">
              <tr>
                <th className="text-left px-5 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">User</th>
                <th className="text-left px-5 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">Stats</th>
                <th className="text-left px-5 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">Role</th>
                <th className="text-left px-5 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">Status</th>
                <th className="text-left px-5 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wider">Joined</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filtered.map(u => (
                <tr key={u.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-indigo-500 flex items-center justify-center text-white text-sm font-bold flex-shrink-0">
                        {u.username[0].toUpperCase()}
                      </div>
                      <div>
                        <p className="font-medium text-gray-900">{u.username}</p>
                        <p className="text-xs text-gray-400">{u.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="text-xs text-gray-500 space-y-0.5">
                      <p>{u.chat_count} chats</p>
                      <p>{u.message_count} messages</p>
                      <p>{u.document_count} docs</p>
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    {u.is_admin ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-700 border border-indigo-200">
                        <ShieldCheck size={11} /> Admin
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-500 border border-gray-200">
                        <Users size={11} /> Member
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3.5">
                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${
                      u.is_active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'
                    }`}>
                      {u.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-xs text-gray-400">
                    {u.created_at ? new Date(u.created_at).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-5 py-3.5">
                    {u.id !== me?.id && (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleToggleAdmin(u.id)}
                          title={u.is_admin ? 'Remove admin role' : 'Promote to admin'}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition border ${
                            u.is_admin
                              ? 'border-indigo-200 text-indigo-600 hover:bg-indigo-50'
                              : 'border-amber-200 text-amber-600 hover:bg-amber-50'
                          }`}
                        >
                          <ShieldCheck size={12} />
                          {u.is_admin ? 'Demote' : 'Promote'}
                        </button>
                        <button
                          onClick={() => handleToggleActive(u.id)}
                          title={u.is_active ? 'Deactivate account' : 'Activate account'}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition border ${
                            u.is_active
                              ? 'border-red-200 text-red-500 hover:bg-red-50'
                              : 'border-green-200 text-green-600 hover:bg-green-50'
                          }`}
                        >
                          {u.is_active ? <UserX size={12} /> : <UserCheck size={12} />}
                          {u.is_active ? 'Disable' : 'Enable'}
                        </button>
                      </div>
                    )}
                    {u.id === me?.id && (
                      <span className="text-xs text-gray-400 italic">You</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <p className="text-sm text-center text-gray-400 py-8">No users found</p>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Analytics tab ────────────────────────────────────────────────────────────

const PERIODS = [
  { value: '1d',  label: 'Last 24h' },
  { value: '7d',  label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: '90d', label: 'Last 90 Days' },
  { value: 'all', label: 'All Time' },
];

function MiniBarChart({ data }) {
  if (!data?.length) return null;
  const max = Math.max(...data.map(d => d.count), 1);
  return (
    <div className="flex items-end gap-1 h-24">
      {data.map((d, i) => (
        <div key={i} className="flex-1 flex flex-col items-center gap-1" title={`${d.date}: ${d.count}`}>
          <div
            className="w-full bg-indigo-500 rounded-t transition-all"
            style={{ height: `${(d.count / max) * 80}px`, minHeight: d.count > 0 ? '4px' : '0' }}
          />
        </div>
      ))}
    </div>
  );
}

function AnalyticsTab() {
  const [period, setPeriod] = useState('7d');
  const [data, setData] = useState(null);
  const [feedbackData, setFeedbackData] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetch = async (p) => {
    setLoading(true);
    try {
      const [d, fb] = await Promise.all([getAnalytics(p), getFeedbackAnalytics(p)]);
      setData(d);
      setFeedbackData(fb);
    } catch { toast.error('Failed to load analytics'); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetch(period); }, [period]);

  const overview = data?.overview || {};

  return (
    <div className="space-y-6">
      {/* Period filter */}
      <div className="flex gap-1 bg-gray-100 rounded-xl p-1 w-fit">
        {PERIODS.map(p => (
          <button key={p.value} onClick={() => setPeriod(p.value)}
            className={`px-4 py-1.5 rounded-lg text-sm font-medium transition ${
              period === p.value ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 size={24} className="animate-spin text-indigo-400" />
        </div>
      ) : (
        <>
          {/* Overview cards */}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
            <StatCard label="Total Messages"  value={overview.total_messages}  icon={MessageSquare} color="bg-indigo-500" />
            <StatCard label="Total Chats"     value={overview.total_chats}     icon={TrendingUp}    color="bg-purple-500" />
            <StatCard label="Active Users"    value={overview.active_users}    icon={Activity}      color="bg-green-500" />
            <StatCard label="Models Used"     value={overview.models_used}     icon={Bot}           color="bg-amber-500" />
          </div>

          {/* Messages per day */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
            <h3 className="text-sm font-semibold text-gray-900 mb-4">Messages Per Day</h3>
            <MiniBarChart data={data?.messages_per_day} />
            <div className="flex justify-between mt-2">
              <span className="text-xs text-gray-400">{data?.messages_per_day?.[0]?.date}</span>
              <span className="text-xs text-gray-400">{data?.messages_per_day?.[data.messages_per_day.length - 1]?.date}</span>
            </div>
          </div>

          {/* Model Usage + Top Users — two-column grid */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">

            {/* Model Usage table */}
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
              <h3 className="text-sm font-semibold text-gray-900 mb-4">Model Usage</h3>
              {data?.model_usage?.length > 0 ? (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className="text-left text-xs font-semibold text-gray-400 pb-2 pr-4 uppercase tracking-wide">Model</th>
                      <th className="text-right text-xs font-semibold text-gray-400 pb-2 uppercase tracking-wide">Messages</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.model_usage.map((m, i) => (
                      <tr key={i} className="border-b border-gray-50 last:border-0 hover:bg-gray-50 transition">
                        <td className="py-2.5 pr-4">
                          <span className="font-mono text-xs text-gray-700 bg-gray-100 px-2 py-0.5 rounded-md truncate block max-w-[200px]" title={m.model}>
                            {m.model}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <span className="font-semibold text-gray-900">{m.count}</span>
                          <span className="text-xs text-gray-400 ml-1">({m.percentage}%)</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-gray-400 text-center py-6">No model usage data for this period</p>
              )}
            </div>

            {/* Top Users table */}
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
              <h3 className="text-sm font-semibold text-gray-900 mb-4">Top Users</h3>
              {data?.top_users?.length > 0 ? (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className="text-left text-xs font-semibold text-gray-400 pb-2 uppercase tracking-wide">User</th>
                      <th className="text-right text-xs font-semibold text-gray-400 pb-2 uppercase tracking-wide">Messages</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.top_users.map((u, i) => {
                      const initials = (u.username || u.email || '?').slice(0, 2).toUpperCase();
                      const colors = ['bg-indigo-500','bg-purple-500','bg-green-500','bg-amber-500','bg-rose-500'];
                      const color = colors[i % colors.length];
                      return (
                        <tr key={u.id} className="border-b border-gray-50 last:border-0 hover:bg-gray-50 transition">
                          <td className="py-2.5 pr-4">
                            <div className="flex items-center gap-2.5">
                              <div className={`w-8 h-8 rounded-full ${color} flex items-center justify-center text-white text-xs font-bold flex-shrink-0`}>
                                {initials}
                              </div>
                              <div className="min-w-0">
                                <p className="font-medium text-gray-900 truncate">{u.username}</p>
                                <p className="text-xs text-gray-400 truncate">{u.email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 text-right">
                            <span className="font-semibold text-gray-900">{u.message_count}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-gray-400 text-center py-6">No user activity for this period</p>
              )}
            </div>

          </div>

          {/* ── Response Quality Survey ── */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
            <div className="flex items-center gap-2 mb-1">
              <h3 className="text-sm font-semibold text-gray-900">Response Quality Survey</h3>
              <span className="text-[10px] font-medium bg-indigo-50 text-indigo-600 border border-indigo-100 px-2 py-0.5 rounded-full">
                Based on user likes / dislikes
              </span>
            </div>
            <p className="text-xs text-gray-400 mb-5">
              Total votes: <strong>{feedbackData?.total_votes ?? 0}</strong> · period: {period}
            </p>

            {feedbackData?.feedback?.length > 0 ? (
              <div className="space-y-4">
                {feedbackData.feedback.map((row, i) => {
                  const total = row.total || 1;
                  const upPct  = Math.round(row.up   / total * 100);
                  const downPct = Math.round(row.down / total * 100);
                  return (
                    <div key={i}>
                      {/* Model name + counts */}
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-mono text-gray-700 bg-gray-100 px-2 py-0.5 rounded-md truncate max-w-[55%]" title={row.model}>
                          {row.model}
                        </span>
                        <div className="flex items-center gap-3 text-xs text-gray-500">
                          <span className="flex items-center gap-1 text-green-600 font-medium">
                            <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M2 10.5a1.5 1.5 0 113 0v6a1.5 1.5 0 01-3 0v-6zM6 10.333v5.43a2 2 0 001.106 1.79l.05.025A4 4 0 008.943 18h5.416a2 2 0 001.962-1.608l1.2-6A2 2 0 0015.56 8H12V4a2 2 0 00-2-2 1 1 0 00-1 1v.667a4 4 0 01-.8 2.4L6.8 7.933a4 4 0 00-.8 2.4z"/></svg>
                            {row.up}
                          </span>
                          <span className="flex items-center gap-1 text-red-400 font-medium">
                            <svg className="w-3 h-3 rotate-180" fill="currentColor" viewBox="0 0 20 20"><path d="M2 10.5a1.5 1.5 0 113 0v6a1.5 1.5 0 01-3 0v-6zM6 10.333v5.43a2 2 0 001.106 1.79l.05.025A4 4 0 008.943 18h5.416a2 2 0 001.962-1.608l1.2-6A2 2 0 0015.56 8H12V4a2 2 0 00-2-2 1 1 0 00-1 1v.667a4 4 0 01-.8 2.4L6.8 7.933a4 4 0 00-.8 2.4z"/></svg>
                            {row.down}
                          </span>
                          <span className="text-gray-400">{row.satisfaction}% positive</span>
                        </div>
                      </div>

                      {/* Stacked bar */}
                      <div className="w-full h-5 rounded-full overflow-hidden bg-gray-100 flex">
                        {upPct > 0 && (
                          <div
                            className="h-full bg-green-400 transition-all duration-500 flex items-center justify-center"
                            style={{ width: `${upPct}%` }}
                            title={`${upPct}% positive`}
                          >
                            {upPct >= 10 && (
                              <span className="text-[10px] text-white font-semibold">{upPct}%</span>
                            )}
                          </div>
                        )}
                        {downPct > 0 && (
                          <div
                            className="h-full bg-red-400 transition-all duration-500 flex items-center justify-center"
                            style={{ width: `${downPct}%` }}
                            title={`${downPct}% negative`}
                          >
                            {downPct >= 10 && (
                              <span className="text-[10px] text-white font-semibold">{downPct}%</span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Legend */}
                <div className="flex items-center gap-4 pt-2 border-t border-gray-50">
                  <div className="flex items-center gap-1.5 text-xs text-gray-500">
                    <div className="w-3 h-3 rounded-sm bg-green-400" /> Positive (liked)
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-gray-500">
                    <div className="w-3 h-3 rounded-sm bg-red-400" /> Negative (disliked)
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-10 gap-2 text-center">
                <p className="text-sm text-gray-400">No feedback collected yet</p>
                <p className="text-xs text-gray-300">Users can like or dislike responses in the chat — results appear here</p>
              </div>
            )}
          </div>

        </>
      )}
    </div>
  );
}

// ─── Admin Settings tab ───────────────────────────────────────────────────────

function AdminSettingsTab() {
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getAdminSettings().then(setSettings).catch(() => toast.error('Failed to load')).finally(() => setLoading(false));
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await updateAdminSettings({
        allow_signup: settings.allow_signup,
        max_upload_mb: settings.max_upload_mb,
        default_model: settings.default_model,
      });
      setSettings(updated);
      toast.success('Admin settings saved');
    } catch { toast.error('Failed to save'); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 size={24} className="animate-spin text-indigo-400" /></div>;
  if (!settings) return null;

  return (
    <div className="max-w-xl space-y-6">
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-5">
        <h3 className="text-sm font-semibold text-gray-900">Application Configuration</h3>

        <div className="flex items-center justify-between py-3 border-b border-gray-100">
          <div>
            <p className="text-sm font-medium text-gray-900">Allow New Signups</p>
            <p className="text-xs text-gray-500">Allow new users to register accounts</p>
          </div>
          <button
            onClick={() => setSettings(s => ({ ...s, allow_signup: !s.allow_signup }))}
            className={`relative w-11 h-6 rounded-full transition-colors ${settings.allow_signup ? 'bg-indigo-600' : 'bg-gray-300'}`}
          >
            <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${settings.allow_signup ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
        </div>

        <div>
          <label className="text-sm font-medium text-gray-900 block mb-1">Max Upload Size (MB)</label>
          <input
            type="number"
            min={1}
            max={500}
            value={settings.max_upload_mb}
            onChange={e => setSettings(s => ({ ...s, max_upload_mb: parseInt(e.target.value) || 50 }))}
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
        </div>

        <div>
          <label className="text-sm font-medium text-gray-900 block mb-1">Default AI Model</label>
          <input
            value={settings.default_model}
            onChange={e => setSettings(s => ({ ...s, default_model: e.target.value }))}
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
        </div>

        <div className="bg-gray-50 rounded-xl p-4 space-y-2">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">System Info</p>
          <p className="text-sm text-gray-600"><span className="font-medium">App Name:</span> {settings.app_name}</p>
          <p className="text-sm text-gray-600"><span className="font-medium">Version:</span> {settings.version}</p>
        </div>
      </div>

      <button
        onClick={handleSave}
        disabled={saving}
        className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition"
      >
        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
        Save Settings
      </button>
    </div>
  );
}

// ─── Main AdminPage ───────────────────────────────────────────────────────────

const TABS = [
  { id: 'users',     label: 'Users',     icon: Users },
  { id: 'analytics', label: 'Analytics', icon: BarChart2 },
  { id: 'settings',  label: 'Settings',  icon: Settings },
];

export default function AdminPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('users');

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      {/* Header */}
      <div className="flex items-center gap-3 px-6 py-4 bg-white border-b border-gray-100 shrink-0">
        <button onClick={() => navigate(-1)} className="p-2 hover:bg-gray-100 rounded-xl text-gray-500">
          <ArrowLeft size={18} />
        </button>
        <ShieldCheck className="w-5 h-5 text-indigo-500" />
        <h1 className="text-lg font-bold text-gray-900">Admin Panel</h1>
        <span className="ml-2 text-xs font-medium text-indigo-600 bg-indigo-50 px-2.5 py-1 rounded-full">Admin</span>
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar nav */}
        <div className="w-52 flex-shrink-0 bg-white border-r border-gray-100 py-4 overflow-y-auto">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors ${
                activeTab === id
                  ? 'text-indigo-700 bg-indigo-50 border-r-2 border-indigo-600'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50'
              }`}
            >
              <Icon size={16} className="flex-shrink-0" />
              {label}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto p-6">
          {activeTab === 'users'     && <UsersTab />}
          {activeTab === 'analytics' && <AnalyticsTab />}
          {activeTab === 'settings'  && <AdminSettingsTab />}
        </div>
      </div>
    </div>
  );
}
