import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Sparkles, Plus, Search, StickyNote, MessageSquare,
  ChevronLeft, ChevronRight, Trash2, LogOut, Loader2,
  LayoutDashboard, Settings, Archive, ShieldCheck, UserCog,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { getChatHistory, deleteChat } from '../api/chatApi';
import { useNavigate, useLocation } from 'react-router-dom';
import api from '../api/client';
import toast from 'react-hot-toast';

// ─── Profile popup menu ───────────────────────────────────────────────────────

function RoleBadge({ isAdmin }) {
  return isAdmin ? (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-accent-600 bg-accent-50 border border-accent-200 px-2 py-0.5 rounded-full">
      <ShieldCheck size={9} /> Admin
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-gray-500 bg-gray-100 border border-gray-200 px-2 py-0.5 rounded-full">
      <UserCog size={9} /> Member
    </span>
  );
}

function ProfileMenu({ user, onClose, onSettings, onArchive, onAdmin, onLogout }) {
  const menuRef = useRef(null);
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    const handler = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  const handleRequestAdmin = async () => {
    setRequesting(true);
    try {
      await api.post('/auth/request-admin');
      toast.success('Request sent to the admin!');
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to send request');
    } finally {
      setRequesting(false);
    }
  };

  const Item = ({ icon: Icon, label, onClick, danger, highlight, disabled }) => (
    <button
      onClick={() => { if (!disabled) { onClick(); onClose(); } }}
      disabled={disabled}
      className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm rounded-xl transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed ${
        danger
          ? 'text-red-400 hover:bg-red-500/10'
          : highlight
          ? 'text-amber-600 hover:bg-amber-50'
          : 'text-gray-700 hover:bg-accent-50 hover:text-accent-700'
      }`}
    >
      <Icon size={15} className="flex-shrink-0" />
      {label}
    </button>
  );

  return (
    <div
      ref={menuRef}
      className="absolute bottom-16 left-3 right-3 bg-white rounded-2xl shadow-2xl border border-gray-100 py-2 z-50 overflow-hidden"
    >
      {/* User info header with role badge */}
      <div className="px-4 py-3 border-b border-gray-100 mb-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-gray-900 truncate">{user?.username}</p>
            <p className="text-xs text-gray-400 truncate">{user?.email}</p>
          </div>
          <RoleBadge isAdmin={user?.is_admin} />
        </div>
        {!user?.is_admin && (
          <p className="text-[10px] text-gray-400 mt-1.5">
            Normal account · contact admin to upgrade
          </p>
        )}
      </div>

      <Item icon={Settings} label="Settings" onClick={onSettings} />
      <Item icon={Archive} label="Archive Chats" onClick={onArchive} />
      {user?.is_admin ? (
        <Item icon={ShieldCheck} label="Admin Panel" onClick={onAdmin} />
      ) : (
        <Item
          icon={requesting ? Loader2 : ShieldCheck}
          label={requesting ? 'Sending request…' : 'Request Admin Access'}
          onClick={handleRequestAdmin}
          highlight
          disabled={requesting}
        />
      )}
      <div className="border-t border-gray-100 mt-1 pt-1">
        <Item icon={LogOut} label="Sign out" onClick={onLogout} danger />
      </div>
    </div>
  );
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────

export default function Sidebar() {
  const { user, logout } = useAuth();
  const { startNewChat, chatId } = useChat();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [groups, setGroups] = useState({ Today: [], Yesterday: [], Older: [] });
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [activeChatId, setActiveChatId] = useState(null);
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const data = await getChatHistory();
      setGroups(data.groups || {});
    } catch { /* silently ignore */ }
    finally { setLoadingHistory(false); }
  }, []);

  useEffect(() => { fetchHistory(); }, [fetchHistory, chatId]);

  const handleNewChat = async () => {
    try {
      const id = await startNewChat();
      setActiveChatId(id);
      navigate(`/chat?chatId=${id}`);
    } catch { toast.error('Failed to create new chat'); }
  };

  const handleSelectChat = (chat) => {
    setActiveChatId(chat.id);
    navigate(`/chat?chatId=${chat.id}`);
  };

  const handleDeleteChat = async (e, id) => {
    e.stopPropagation();
    try {
      await deleteChat(id);
      toast.success('Chat deleted');
      fetchHistory();
    } catch { toast.error('Failed to delete chat'); }
  };

  const filteredGroups = Object.entries(groups).reduce((acc, [label, chats]) => {
    const filtered = (chats || []).filter(c =>
      c.title.toLowerCase().includes(searchTerm.toLowerCase())
    );
    if (filtered.length > 0) acc[label] = filtered;
    return acc;
  }, {});

  const isActive = (path) => location.pathname === path;
  const avatarLetter = user?.username?.[0]?.toUpperCase() || 'U';

  return (
    <div className={`relative flex flex-col h-full bg-accent-900 text-white transition-all duration-300 ${collapsed ? 'w-16' : 'w-64'} flex-shrink-0`}>

      {/* Profile popup */}
      {showProfileMenu && !collapsed && (
        <ProfileMenu
          user={user}
          onClose={() => setShowProfileMenu(false)}
          onSettings={() => navigate('/settings')}
          onArchive={() => navigate('/archive')}
          onAdmin={() => navigate('/admin')}
          onLogout={logout}
        />
      )}

      {/* Header */}
      <div className="flex items-center justify-between px-4 py-4 border-b border-accent-800">
        {!collapsed && (
          <button
            onClick={() => navigate('/workspace')}
            className="flex items-center gap-2 min-w-0 hover:opacity-80 transition-opacity text-left"
          >
            <div className="w-7 h-7 rounded-lg bg-accent-400 flex items-center justify-center flex-shrink-0">
              <Sparkles size={14} className="text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">Doc AI Workspace</p>
              <p className="text-xs text-accent-300 truncate">AI Document Hub</p>
            </div>
          </button>
        )}
        <button
          onClick={() => setCollapsed(v => !v)}
          className="w-7 h-7 rounded-lg bg-accent-800 hover:bg-accent-700 flex items-center justify-center transition-colors flex-shrink-0"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>

      {/* New Chat */}
      <div className="px-3 pt-3">
        <button
          onClick={handleNewChat}
          title="New Chat"
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-accent-600 hover:bg-accent-500 transition-colors ${collapsed ? 'justify-center' : ''}`}
        >
          <Plus size={16} className="flex-shrink-0" />
          {!collapsed && <span className="text-sm font-medium">New Chat</span>}
        </button>
      </div>

      {/* Search */}
      {!collapsed && (
        <div className="px-3 pt-3">
          <div className="flex items-center gap-2 bg-accent-800 rounded-xl px-3 py-2">
            <Search size={14} className="text-accent-400 flex-shrink-0" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search chats…"
              className="flex-1 bg-transparent text-sm text-white placeholder-accent-400 focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Nav: Workspace */}
      <div className="px-3 pt-2">
        <button
          onClick={() => navigate('/workspace')}
          title="Workspace"
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors ${
            isActive('/workspace') || isActive('/')
              ? 'bg-accent-700 text-white'
              : 'text-accent-300 hover:bg-accent-800 hover:text-white'
          } ${collapsed ? 'justify-center' : ''}`}
        >
          <LayoutDashboard size={16} className="flex-shrink-0" />
          {!collapsed && <span className="text-sm">Workspace</span>}
        </button>
      </div>

      {/* Nav: Notes */}
      <div className="px-3 pt-1">
        <button
          onClick={() => navigate('/notes')}
          title="Notes"
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors ${
            isActive('/notes')
              ? 'bg-accent-700 text-white'
              : 'text-accent-300 hover:bg-accent-800 hover:text-white'
          } ${collapsed ? 'justify-center' : ''}`}
        >
          <StickyNote size={16} className="flex-shrink-0" />
          {!collapsed && <span className="text-sm">Notes</span>}
        </button>
      </div>

      {/* History */}
      {!collapsed && (
        <div className="px-4 pt-3 pb-1">
          <p className="text-xs font-semibold text-accent-400 uppercase tracking-wider">History</p>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-3 pb-2 space-y-1">
        {loadingHistory && !collapsed && (
          <div className="flex justify-center py-4">
            <Loader2 size={16} className="animate-spin text-accent-400" />
          </div>
        )}
        {!loadingHistory && !collapsed && Object.keys(filteredGroups).length === 0 && (
          <p className="text-xs text-accent-400 text-center py-4">No chats yet</p>
        )}
        {!collapsed && Object.entries(filteredGroups).map(([label, chats]) => (
          <div key={label}>
            <p className="text-xs text-accent-400 px-2 py-1.5">{label}</p>
            {chats.map(chat => (
              <div
                key={chat.id}
                onClick={() => handleSelectChat(chat)}
                className={`group flex items-center gap-2 px-2 py-2 rounded-xl cursor-pointer transition-colors ${
                  activeChatId === chat.id ? 'bg-accent-700' : 'hover:bg-accent-800'
                }`}
              >
                <MessageSquare size={13} className="text-accent-400 flex-shrink-0" />
                <span className="flex-1 text-xs text-accent-100 truncate">{chat.title || 'Untitled'}</span>
                <button
                  onClick={(e) => handleDeleteChat(e, chat.id)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:text-red-400 text-accent-400 transition-all"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* User footer — click avatar/name to open profile menu */}
      <div className="border-t border-accent-800 px-3 py-3">
        <button
          onClick={() => !collapsed && setShowProfileMenu(v => !v)}
          title={collapsed ? user?.username : 'Profile menu'}
          className={`w-full flex items-center gap-2 rounded-xl transition-colors hover:bg-accent-800 px-1 py-1 ${collapsed ? 'justify-center' : ''}`}
        >
          <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold ring-2 ${
            user?.is_admin ? 'ring-accent-400 bg-accent-500' : 'ring-gray-500/40 bg-accent-600'
          }`}>
            {user?.avatar_url
              ? <img src={user.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover" />
              : avatarLetter
            }
          </div>
          {!collapsed && (
            <div className="flex-1 min-w-0 text-left">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-medium truncate">{user?.username}</p>
                {user?.is_admin && (
                  <span className="flex-shrink-0 text-[9px] font-bold text-accent-300 bg-accent-800 px-1.5 py-0.5 rounded-full leading-none">
                    ADMIN
                  </span>
                )}
              </div>
              <p className="text-xs text-accent-400 truncate">{user?.email}</p>
            </div>
          )}
        </button>
      </div>
    </div>
  );
}
