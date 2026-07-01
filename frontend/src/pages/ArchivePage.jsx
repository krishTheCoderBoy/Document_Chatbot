/**
 * ArchivePage — view all chats, select, and archive them.
 * Also shows already-archived chats with unarchive option.
 */
import { useState, useEffect } from 'react';
import {
  Archive, ArrowLeft, MessageSquare, Loader2,
  ArchiveRestore, Trash2, CheckSquare, Square, Search,
} from 'lucide-react';
import { getChatHistory, deleteChat } from '../api/chatApi';
import { getArchivedChats, archiveChats, unarchiveChats } from '../api/archiveApi';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';

function ChatRow({ chat, selected, onToggle, action }) {
  return (
    <div
      className={`flex items-center gap-3 px-4 py-3 rounded-2xl border transition-all cursor-pointer ${
        selected
          ? 'border-indigo-400 bg-indigo-50'
          : 'border-gray-200 bg-white hover:border-indigo-300 hover:bg-gray-50'
      }`}
      onClick={onToggle}
    >
      <button onClick={e => { e.stopPropagation(); onToggle(); }} className="flex-shrink-0">
        {selected
          ? <CheckSquare size={18} className="text-indigo-600" />
          : <Square size={18} className="text-gray-400" />
        }
      </button>
      <MessageSquare size={15} className="text-gray-400 flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-gray-900 truncate">{chat.title || 'Untitled'}</p>
        <p className="text-xs text-gray-400">
          {new Date(chat.updated_at || chat.created_at).toLocaleString()}
        </p>
      </div>
      {action}
    </div>
  );
}

export default function ArchivePage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('active'); // 'active' | 'archived'
  const [activeChats, setActiveChats] = useState([]);
  const [archivedChats, setArchivedChats] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [histData, archData] = await Promise.all([
        getChatHistory(),
        getArchivedChats(),
      ]);
      const all = [
        ...(histData.groups?.Today || []),
        ...(histData.groups?.Yesterday || []),
        ...(histData.groups?.Older || []),
      ];
      setActiveChats(all);
      setArchivedChats(archData.chats || []);
    } catch { toast.error('Failed to load chats'); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchAll(); }, []);

  const toggle = (id) => setSelected(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const toggleAll = (chats) => {
    if (selected.size === chats.length) setSelected(new Set());
    else setSelected(new Set(chats.map(c => c.id)));
  };

  const handleArchive = async () => {
    if (!selected.size) return;
    try {
      await archiveChats([...selected]);
      toast.success(`${selected.size} chat(s) archived`);
      setSelected(new Set());
      fetchAll();
    } catch { toast.error('Failed to archive'); }
  };

  const handleUnarchive = async () => {
    if (!selected.size) return;
    try {
      await unarchiveChats([...selected]);
      toast.success(`${selected.size} chat(s) restored`);
      setSelected(new Set());
      fetchAll();
    } catch { toast.error('Failed to restore'); }
  };

  const handleDelete = async (id, e) => {
    e.stopPropagation();
    if (!window.confirm('Permanently delete this chat?')) return;
    try {
      await deleteChat(id);
      toast.success('Chat deleted');
      fetchAll();
    } catch { toast.error('Failed to delete'); }
  };

  const filtered = (list) =>
    list.filter(c => c.title?.toLowerCase().includes(search.toLowerCase()));

  const currentList = filtered(tab === 'active' ? activeChats : archivedChats);

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      {/* Header */}
      <div className="flex items-center gap-3 px-6 py-4 bg-white border-b border-gray-100 shrink-0">
        <button onClick={() => navigate(-1)} className="p-2 hover:bg-gray-100 rounded-xl text-gray-500">
          <ArrowLeft size={18} />
        </button>
        <Archive className="w-5 h-5 text-indigo-500" />
        <h1 className="text-lg font-bold text-gray-900">Archive Chats</h1>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-3xl mx-auto">
          {/* Tabs */}
          <div className="flex gap-1 bg-gray-100 rounded-xl p-1 mb-6 w-fit">
            {[
              { id: 'active',   label: `Active (${activeChats.length})` },
              { id: 'archived', label: `Archived (${archivedChats.length})` },
            ].map(t => (
              <button key={t.id} onClick={() => { setTab(t.id); setSelected(new Set()); }}
                className={`px-5 py-2 rounded-lg text-sm font-medium transition ${
                  tab === t.id ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Search + bulk action */}
          <div className="flex items-center gap-3 mb-4">
            <div className="flex-1 flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-2.5 focus-within:border-indigo-400 transition">
              <Search size={15} className="text-gray-400" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search chats…"
                className="flex-1 text-sm focus:outline-none bg-transparent text-gray-700"
              />
            </div>
            {selected.size > 0 && (
              tab === 'active' ? (
                <button
                  onClick={handleArchive}
                  className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-xl transition"
                >
                  <Archive size={14} /> Archive {selected.size}
                </button>
              ) : (
                <button
                  onClick={handleUnarchive}
                  className="flex items-center gap-2 px-4 py-2.5 bg-green-600 hover:bg-green-700 text-white text-sm font-medium rounded-xl transition"
                >
                  <ArchiveRestore size={14} /> Restore {selected.size}
                </button>
              )
            )}
          </div>

          {/* Select all */}
          {currentList.length > 0 && (
            <div className="flex items-center gap-2 mb-3">
              <button
                onClick={() => toggleAll(currentList)}
                className="flex items-center gap-2 text-sm text-gray-500 hover:text-indigo-600 transition"
              >
                {selected.size === currentList.length
                  ? <CheckSquare size={16} className="text-indigo-600" />
                  : <Square size={16} />
                }
                {selected.size === currentList.length ? 'Deselect all' : 'Select all'}
              </button>
              {selected.size > 0 && (
                <span className="text-xs text-gray-400">{selected.size} selected</span>
              )}
            </div>
          )}

          {/* List */}
          {loading ? (
            <div className="flex justify-center py-12">
              <Loader2 size={24} className="animate-spin text-indigo-400" />
            </div>
          ) : currentList.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 opacity-60">
              <Archive size={40} className="text-indigo-300" />
              <p className="text-sm text-gray-500">
                {tab === 'active' ? 'No active chats' : 'No archived chats'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {currentList.map(chat => (
                <ChatRow
                  key={chat.id}
                  chat={chat}
                  selected={selected.has(chat.id)}
                  onToggle={() => toggle(chat.id)}
                  action={
                    <button
                      onClick={(e) => handleDelete(chat.id, e)}
                      className="p-1.5 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-500 transition opacity-0 group-hover:opacity-100"
                      title="Delete permanently"
                    >
                      <Trash2 size={14} />
                    </button>
                  }
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
