/**
 * SettingsPage — General, Account, Personalization, About
 * Accessible at /settings. Sidebar is still visible.
 */
import { useState, useEffect } from 'react';
import {
  Settings, User, Palette, Info, Save, Camera, Bell,
  Globe, Moon, Sun, Monitor, Check, Loader2, ArrowLeft, Lock, KeyRound,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { updateProfile } from '../api/archiveApi';
import AIProvidersTab from '../components/AIProvidersTab';
import { applyTheme } from '../utils/theme';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';

// ─── Tab list ─────────────────────────────────────────────────────────────────

const TABS = [
  { id: 'general',        label: 'General',         icon: Settings },
  { id: 'account',        label: 'Account',         icon: User },
  { id: 'personalization',label: 'Personalization', icon: Palette },
  { id: 'ai-providers',   label: 'AI Providers',    icon: KeyRound },
  { id: 'about',          label: 'About',           icon: Info },
];

// ─── General tab ─────────────────────────────────────────────────────────────

function ThemeCard({ value, current, label, icon: Icon, onSelect }) {
  const active = value === current;
  return (
    <button
      onClick={() => onSelect(value)}
      className={`flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all ${
        active
          ? 'border-accent-500 bg-accent-50 shadow-sm'
          : 'border-gray-200 hover:border-accent-300 hover:bg-gray-50'
      }`}
    >
      <Icon size={24} className={active ? 'text-accent-600' : 'text-gray-500'} />
      <span className={`text-sm font-medium ${active ? 'text-accent-700' : 'text-gray-600'}`}>{label}</span>
      {active && <Check size={14} className="text-accent-500" />}
    </button>
  );
}

function GeneralTab({ user, onSave }) {
  const [theme, setTheme] = useState(user?.theme || 'default');
  const [language, setLanguage] = useState(user?.language || 'en');
  const [notifications, setNotifications] = useState(
    user?.notifications_enabled !== false
  );
  const [saving, setSaving] = useState(false);

  // Preview the theme live as the user clicks a card, before Save.
  const handleSelectTheme = (value) => {
    setTheme(value);
    applyTheme(value, user?.accent_color);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ theme, language, notifications_enabled: notifications });
      toast.success('General settings saved');
    } catch {
      toast.error('Failed to save settings');
      applyTheme(user?.theme, user?.accent_color); // revert live preview on failure
    }
    finally { setSaving(false); }
  };

  return (
    <div className="space-y-8">
      {/* Theme */}
      <section>
        <h3 className="text-base font-semibold text-gray-900 mb-1">Theme</h3>
        <p className="text-sm text-gray-500 mb-4">Choose how the application looks.</p>
        <div className="grid grid-cols-3 gap-3">
          <ThemeCard value="light"   current={theme} label="Light"   icon={Sun}     onSelect={handleSelectTheme} />
          <ThemeCard value="dark"    current={theme} label="Dark"    icon={Moon}    onSelect={handleSelectTheme} />
          <ThemeCard value="default" current={theme} label="System"  icon={Monitor} onSelect={handleSelectTheme} />
        </div>
      </section>

      {/* Language */}
      <section>
        <h3 className="text-base font-semibold text-gray-900 mb-1">Language</h3>
        <p className="text-sm text-gray-500 mb-3">Select your preferred interface language.</p>
        <select
          value={language}
          onChange={e => setLanguage(e.target.value)}
          className="w-full max-w-xs border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400 bg-white"
        >
          <option value="en">English</option>
          <option value="es">Spanish</option>
          <option value="fr">French</option>
          <option value="de">German</option>
          <option value="ja">Japanese</option>
          <option value="zh">Chinese</option>
          <option value="hi">Hindi</option>
        </select>
        <p className="text-xs text-amber-600 mt-2">
          Translating the interface is coming soon — your preference is saved but the UI stays in English for now.
        </p>
      </section>

      {/* Notifications */}
      <section>
        <h3 className="text-base font-semibold text-gray-900 mb-1">Notifications</h3>
        <p className="text-sm text-gray-500 mb-4">Control how you receive notifications.</p>
        <div className="space-y-3">
          <label className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl cursor-pointer hover:bg-gray-100 transition">
            <div className="flex items-center gap-3">
              <Bell size={18} className="text-accent-500" />
              <div>
                <p className="text-sm font-medium text-gray-900">Enable notifications</p>
                <p className="text-xs text-gray-500">Receive updates and alerts from the system</p>
              </div>
            </div>
            <button
              onClick={() => setNotifications(v => !v)}
              className={`relative w-11 h-6 rounded-full transition-colors ${notifications ? 'bg-accent-600' : 'bg-gray-300'}`}
            >
              <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${notifications ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </button>
          </label>
        </div>
      </section>

      <button
        onClick={handleSave}
        disabled={saving}
        className="flex items-center gap-2 px-6 py-2.5 bg-accent-600 hover:bg-accent-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition"
      >
        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
        Save Changes
      </button>
    </div>
  );
}

// ─── Account tab ─────────────────────────────────────────────────────────────

function AccountTab({ user, onSave }) {
  const [username, setUsername] = useState(user?.username || '');
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url || '');
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = { username, full_name: fullName, email, avatar_url: avatarUrl };
      if (newPwd) {
        if (!currentPwd) { toast.error('Enter your current password'); setSaving(false); return; }
        payload.current_password = currentPwd;
        payload.new_password = newPwd;
      }
      await onSave(payload);
      setCurrentPwd('');
      setNewPwd('');
      toast.success('Profile updated');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to update profile');
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-6">
      {/* Avatar preview */}
      <div className="flex items-center gap-4">
        <div className="w-16 h-16 rounded-full bg-accent-500 flex items-center justify-center text-white text-2xl font-bold overflow-hidden flex-shrink-0">
          {avatarUrl
            ? <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
            : username?.[0]?.toUpperCase() || 'U'
          }
        </div>
        <div className="flex-1">
          <label className="text-sm font-medium text-gray-700 block mb-1">Avatar URL</label>
          <input
            type="url"
            value={avatarUrl}
            onChange={e => setAvatarUrl(e.target.value)}
            placeholder="https://example.com/avatar.png"
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="text-sm font-medium text-gray-700 block mb-1">Username</label>
          <input
            value={username}
            onChange={e => setUsername(e.target.value)}
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400"
          />
        </div>
        <div>
          <label className="text-sm font-medium text-gray-700 block mb-1">Full Name</label>
          <input
            value={fullName}
            onChange={e => setFullName(e.target.value)}
            placeholder="Your full name"
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400"
          />
        </div>
        <div className="md:col-span-2">
          <label className="text-sm font-medium text-gray-700 block mb-1">Email</label>
          <input
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400"
          />
        </div>
      </div>

      {/* Password change */}
      <div>
        <h3 className="text-base font-semibold text-gray-900 mb-3 flex items-center gap-2">
          <Lock size={16} /> Change Password
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">Current Password</label>
            <input
              type="password"
              value={currentPwd}
              onChange={e => setCurrentPwd(e.target.value)}
              placeholder="Leave blank to keep current"
              className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400"
            />
          </div>
          <div>
            <label className="text-sm font-medium text-gray-700 block mb-1">New Password</label>
            <input
              type="password"
              value={newPwd}
              onChange={e => setNewPwd(e.target.value)}
              placeholder="Min 6 characters"
              className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400"
            />
          </div>
        </div>
      </div>

      <button
        onClick={handleSave}
        disabled={saving}
        className="flex items-center gap-2 px-6 py-2.5 bg-accent-600 hover:bg-accent-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition"
      >
        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
        Update Profile
      </button>
    </div>
  );
}

// ─── Personalization tab ──────────────────────────────────────────────────────

function PersonalizationTab({ user, onSave }) {
  const [accent, setAccent] = useState(user?.accent_color || 'default');
  const [saving, setSaving] = useState(false);

  const ACCENTS = [
    { value: 'default', label: 'Indigo (Default)', color: '#6366f1' },
    { value: 'blue',    label: 'Ocean Blue',       color: '#3b82f6' },
    { value: 'green',   label: 'Emerald',          color: '#10b981' },
    { value: 'rose',    label: 'Rose',             color: '#f43f5e' },
    { value: 'amber',   label: 'Amber',            color: '#f59e0b' },
    { value: 'slate',   label: 'Slate',            color: '#64748b' },
  ];

  // Preview the accent color live as the user clicks a swatch, before Save.
  const handleSelectAccent = (value) => {
    setAccent(value);
    applyTheme(user?.theme, value);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ accent_color: accent });
      toast.success('Personalization saved');
    } catch {
      toast.error('Failed to save');
      applyTheme(user?.theme, user?.accent_color); // revert live preview on failure
    }
    finally { setSaving(false); }
  };

  return (
    <div className="space-y-8">
      <section>
        <h3 className="text-base font-semibold text-gray-900 mb-1">Color Accent</h3>
        <p className="text-sm text-gray-500 mb-4">Customize the accent color of the interface.</p>
        <div className="grid grid-cols-3 gap-3">
          {ACCENTS.map(t => (
            <button
              key={t.value}
              onClick={() => handleSelectAccent(t.value)}
              className={`flex items-center gap-3 p-3 rounded-2xl border-2 transition-all text-left ${
                accent === t.value
                  ? 'border-accent-500 bg-accent-50'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <span className="w-6 h-6 rounded-full flex-shrink-0" style={{ background: t.color }} />
              <span className="text-sm text-gray-700 font-medium">{t.label}</span>
              {accent === t.value && <Check size={14} className="text-accent-500 ml-auto" />}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3 className="text-base font-semibold text-gray-900 mb-1">Chat Display</h3>
        <p className="text-sm text-gray-500 mb-4">Adjust how chat messages are displayed.</p>
        <div className="space-y-3">
          {[
            { label: 'Compact message spacing', desc: 'Show messages closer together' },
            { label: 'Show timestamps', desc: 'Display time on every message' },
            { label: 'Show model badge', desc: 'Show which AI model answered' },
          ].map(item => (
            <div key={item.label} className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl">
              <div>
                <p className="text-sm font-medium text-gray-900">{item.label}</p>
                <p className="text-xs text-gray-500">{item.desc}</p>
              </div>
              <div className="w-10 h-5 bg-gray-200 rounded-full opacity-50 cursor-not-allowed" title="Coming soon" />
            </div>
          ))}
        </div>
      </section>

      <button
        onClick={handleSave}
        disabled={saving}
        className="flex items-center gap-2 px-6 py-2.5 bg-accent-600 hover:bg-accent-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition"
      >
        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
        Save Changes
      </button>
    </div>
  );
}

// ─── About tab ────────────────────────────────────────────────────────────────

function AboutTab() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 p-6 bg-gradient-to-r from-accent-50 to-purple-50 rounded-2xl border border-accent-100">
        <div className="w-16 h-16 rounded-2xl bg-accent-600 flex items-center justify-center flex-shrink-0">
          <Info size={28} className="text-white" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-gray-900">Doc AI Workspace</h2>
          <p className="text-sm text-accent-600 font-medium">Version 2.0.0</p>
        </div>
      </div>

      <div className="prose prose-sm text-gray-600 space-y-4">
        <section className="p-4 bg-white border border-gray-100 rounded-2xl shadow-sm">
          <h3 className="text-sm font-semibold text-gray-900 mb-2">What is this?</h3>
          <p className="text-sm text-gray-600">
            Doc AI Workspace is an intelligent document analysis platform that lets you upload,
            analyze, and chat with your documents using state-of-the-art AI models. Build
            knowledge bases, take smart notes, and get instant answers from your content.
          </p>
        </section>

        <section className="p-4 bg-white border border-gray-100 rounded-2xl shadow-sm">
          <h3 className="text-sm font-semibold text-gray-900 mb-2">Key Features</h3>
          <ul className="text-sm text-gray-600 space-y-1 list-disc list-inside">
            <li>Upload and chat with PDF, DOCX, XLSX, PPTX, and more</li>
            <li>Build persistent knowledge bases from multiple documents</li>
            <li>AI-powered note generation and synthesis</li>
            <li>Streaming responses with multiple AI model support</li>
            <li>Screenshot OCR and reference chat context</li>
          </ul>
        </section>

        <section className="p-4 bg-white border border-gray-100 rounded-2xl shadow-sm">
          <h3 className="text-sm font-semibold text-gray-900 mb-2">Technology</h3>
          <div className="grid grid-cols-2 gap-2 text-sm text-gray-600">
            <div><span className="font-medium">Backend:</span> FastAPI + Python</div>
            <div><span className="font-medium">Frontend:</span> React + Tailwind CSS</div>
            <div><span className="font-medium">Database:</span> SQLite + ChromaDB</div>
            <div><span className="font-medium">AI:</span> OpenRouter + Local LLM</div>
            <div><span className="font-medium">Embeddings:</span> SentenceTransformers</div>
            <div><span className="font-medium">Streaming:</span> SSE</div>
          </div>
        </section>

        <section className="p-4 bg-white border border-gray-100 rounded-2xl shadow-sm">
          <h3 className="text-sm font-semibold text-gray-900 mb-2">Developer</h3>
          <p className="text-sm text-gray-600">
            Built with ❤ for intelligent document processing and knowledge management.
            Designed to work as a private, on-premise AI workspace.
          </p>
        </section>
      </div>
    </div>
  );
}

// ─── Main SettingsPage ────────────────────────────────────────────────────────

export default function SettingsPage() {
  const { user, updateUser } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('general');

  const handleSave = async (patch) => {
    const updated = await updateProfile(patch);
    updateUser(updated);
  };

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      {/* Header */}
      <div className="flex items-center gap-3 px-6 py-4 bg-white border-b border-gray-100 shrink-0">
        <button
          onClick={() => navigate(-1)}
          className="p-2 hover:bg-gray-100 rounded-xl text-gray-500 transition-colors"
        >
          <ArrowLeft size={18} />
        </button>
        <Settings className="w-5 h-5 text-accent-500" />
        <h1 className="text-lg font-bold text-gray-900">Settings</h1>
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
                  ? 'text-accent-700 bg-accent-50 border-r-2 border-accent-600'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50'
              }`}
            >
              <Icon size={16} className="flex-shrink-0" />
              {label}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto p-8">
          <div className="max-w-2xl">
            {activeTab === 'general'         && <GeneralTab         user={user} onSave={handleSave} />}
            {activeTab === 'account'         && <AccountTab         user={user} onSave={handleSave} />}
            {activeTab === 'personalization' && <PersonalizationTab user={user} onSave={handleSave} />}
            {activeTab === 'ai-providers'    && <AIProvidersTab />}
            {activeTab === 'about'           && <AboutTab />}
          </div>
        </div>
      </div>
    </div>
  );
}
