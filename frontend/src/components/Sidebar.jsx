import { useState, useEffect, useCallback } from 'react';
import {
  Sparkles, Plus, Search, StickyNote, MessageSquare,
  ChevronLeft, ChevronRight, Trash2, LogOut, Loader2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { getChatHistory, deleteChat } from '../api/chatApi';
import { useNavigate, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';

export default function Sidebar() {
  const { user, logout } = useAuth();
  const { startNewChat, loadChat, chatId } = useChat();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [groups, setGroups] = useState({ Today: [], Yesterday: [], Older: [] });
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [activeChatId, setActiveChatId] = useState(null);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const data = await getChatHistory();
      setGroups(data.groups || {});
    } catch {
      // silently ignore — user may not have chats yet
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory, chatId]);

  const handleNewChat = async () => {
    try {
      const id = await startNewChat();
      setActiveChatId(id);
      navigate('/workspace');
    } catch {
      toast.error('Failed to create new chat');
    }
  };

  const handleSelectChat = async (chat) => {
    try {
      setActiveChatId(chat.id);
      await loadChat(chat.id);
      navigate('/workspace');
    } catch {
      toast.error('Failed to load chat');
    }
  };

  const handleDeleteChat = async (e, id) => {
    e.stopPropagation();
    try {
      await deleteChat(id);
      toast.success('Chat deleted');
      fetchHistory();
    } catch {
      toast.error('Failed to delete chat');
    }
  };

  const filteredGroups = Object.entries(groups).reduce((acc, [label, chats]) => {
    const filtered = (chats || []).filter(c =>
      c.title.toLowerCase().includes(searchTerm.toLowerCase())
    );
    if (filtered.length > 0) acc[label] = filtered;
    return acc;
  }, {});

  const isActive = (path) => location.pathname === path;

  return (
    <div className={`flex flex-col h-full bg-indigo-900 text-white transition-all duration-300 ${collapsed ? 'w-16' : 'w-64'} flex-shrink-0`}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-4 border-b border-indigo-800">
        {!collapsed && (
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-400 flex items-center justify-center flex-shrink-0">
              <Sparkles size={14} className="text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">DocRAG</p>
              <p className="text-xs text-indigo-300 truncate">AI Workspace</p>
            </div>
          </div>
        )}
        <button
          onClick={() => setCollapsed(v => !v)}
          className="w-7 h-7 rounded-lg bg-indigo-800 hover:bg-indigo-700 flex items-center justify-center transition-colors flex-shrink-0"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>

      {/* New Chat */}
      <div className="px-3 pt-3">
        <button
          onClick={handleNewChat}
          title="New Chat"
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 transition-colors ${collapsed ? 'justify-center' : ''}`}
        >
          <Plus size={16} className="flex-shrink-0" />
          {!collapsed && <span className="text-sm font-medium">New Chat</span>}
        </button>
      </div>

      {/* Search */}
      {!collapsed && (
        <div className="px-3 pt-3">
          <div className="flex items-center gap-2 bg-indigo-800 rounded-xl px-3 py-2">
            <Search size={14} className="text-indigo-400 flex-shrink-0" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search chats…"
              className="flex-1 bg-transparent text-sm text-white placeholder-indigo-400 focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Notes */}
      <div className="px-3 pt-2">
        <button
          onClick={() => navigate('/notes')}
          title="Notes"
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-colors ${
            isActive('/notes')
              ? 'bg-indigo-700 text-white'
              : 'text-indigo-300 hover:bg-indigo-800 hover:text-white'
          } ${collapsed ? 'justify-center' : ''}`}
        >
          <StickyNote size={16} className="flex-shrink-0" />
          {!collapsed && <span className="text-sm">Notes</span>}
        </button>
      </div>

      {/* History header */}
      {!collapsed && (
        <div className="px-4 pt-3 pb-1">
          <p className="text-xs font-semibold text-indigo-400 uppercase tracking-wider">History</p>
        </div>
      )}

      {/* History list */}
      <div className="flex-1 overflow-y-auto px-3 pb-2 space-y-1">
        {loadingHistory && !collapsed && (
          <div className="flex justify-center py-4">
            <Loader2 size={16} className="animate-spin text-indigo-400" />
          </div>
        )}
        {!loadingHistory && !collapsed && Object.keys(filteredGroups).length === 0 && (
          <p className="text-xs text-indigo-400 text-center py-4">No chats yet</p>
        )}
        {!collapsed && Object.entries(filteredGroups).map(([label, chats]) => (
          <div key={label}>
            <p className="text-xs text-indigo-400 px-2 py-1.5">{label}</p>
            {chats.map(chat => (
              <div
                key={chat.id}
                onClick={() => handleSelectChat(chat)}
                className={`group flex items-center gap-2 px-2 py-2 rounded-xl cursor-pointer transition-colors ${
                  activeChatId === chat.id ? 'bg-indigo-700' : 'hover:bg-indigo-800'
                }`}
              >
                <MessageSquare size={13} className="text-indigo-400 flex-shrink-0" />
                <span className="flex-1 text-xs text-indigo-100 truncate">{chat.title || 'Untitled'}</span>
                <button
                  onClick={(e) => handleDeleteChat(e, chat.id)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:text-red-400 text-indigo-400 transition-all"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* User footer */}
      <div className="border-t border-indigo-800 px-3 py-3">
        <div className={`flex items-center gap-2 ${collapsed ? 'justify-center' : ''}`}>
          <div className="w-8 h-8 rounded-full bg-indigo-500 flex items-center justify-center flex-shrink-0 text-sm font-bold">
            {user?.username?.[0]?.toUpperCase() || 'U'}
          </div>
          {!collapsed && (
            <>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium truncate">{user?.username}</p>
                <p className="text-xs text-indigo-400 truncate">{user?.email}</p>
              </div>
              <button
                onClick={logout}
                title="Logout"
                className="p-1.5 rounded-lg hover:bg-red-500/20 text-indigo-400 hover:text-red-400 transition-colors"
              >
                <LogOut size={14} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
