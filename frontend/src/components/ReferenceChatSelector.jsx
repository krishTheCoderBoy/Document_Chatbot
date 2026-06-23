import { useState, useEffect } from 'react';
import { MessageSquare, X, Check, Loader2 } from 'lucide-react';
import { getChatHistory } from '../api/chatApi';
import toast from 'react-hot-toast';

export default function ReferenceChatSelector({ onSelect, onClose, currentChatId, activeChatId }) {
  const [groups, setGroups] = useState({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getChatHistory()
      .then(data => setGroups(data.groups || {}))
      .catch(() => toast.error('Failed to load chat history'))
      .finally(() => setLoading(false));
  }, []);

  const allChats = [
    ...(groups['Today'] || []),
    ...(groups['Yesterday'] || []),
    ...(groups['Older'] || []),
  ].filter(c => c.id !== activeChatId); // exclude current chat from reference list

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-violet-100 flex items-center justify-center">
              <MessageSquare size={16} className="text-violet-600" />
            </div>
            <h2 className="font-semibold text-gray-900">Reference a Previous Chat</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 transition-colors">
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 max-h-80 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-violet-500" />
            </div>
          ) : allChats.length === 0 ? (
            <div className="text-center py-12">
              <MessageSquare size={40} className="mx-auto text-gray-300 mb-3" />
              <p className="text-gray-500 text-sm">No previous chats to reference.</p>
            </div>
          ) : (
            <div className="space-y-1">
              {Object.entries(groups).map(([group, chats]) => {
                const filtered = (chats || []).filter(c => c.id !== activeChatId);
                if (filtered.length === 0) return null;
                return (
                  <div key={group}>
                    <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider px-2 py-2">{group}</p>
                    {filtered.map(chat => (
                      <button
                        key={chat.id}
                        onClick={() => { onSelect(chat); onClose(); }}
                        className={`w-full flex items-center justify-between p-3 rounded-xl transition-all ${
                          currentChatId === chat.id
                            ? 'bg-violet-50 border border-violet-200'
                            : 'hover:bg-gray-50 border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-3 text-left min-w-0">
                          <MessageSquare size={14} className="text-gray-400 flex-shrink-0" />
                          <span className="text-sm text-gray-800 truncate">{chat.title || 'Untitled Chat'}</span>
                        </div>
                        {currentChatId === chat.id && (
                          <Check size={14} className="text-violet-600 flex-shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-6 py-3 border-t border-gray-100 bg-gray-50 flex justify-end">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-900 transition-colors">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
