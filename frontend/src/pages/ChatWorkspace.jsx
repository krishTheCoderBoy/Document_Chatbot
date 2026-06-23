import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Bot, User, ChevronDown, ChevronUp, FileText, BookOpen, MessageSquare, Camera, StickyNote, Sparkles, Loader2 } from 'lucide-react';
import { useChat } from '../context/ChatContext';
import ChatInput from '../components/ChatInput';
import { createKnowledgeBase } from '../api/knowledgeBaseApi';
import toast from 'react-hot-toast';

// ─── Source card ──────────────────────────────────────────────────────────────
const TYPE_COLORS = {
  text:  'bg-blue-100 text-blue-700',
  table: 'bg-green-100 text-green-700',
  code:  'bg-orange-100 text-orange-700',
  image: 'bg-purple-100 text-purple-700',
  slide: 'bg-pink-100 text-pink-700',
  screenshot: 'bg-yellow-100 text-yellow-700',
};

function SourceCard({ source }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden text-xs">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className={`px-1.5 py-0.5 rounded-full font-medium flex-shrink-0 ${TYPE_COLORS[source.item_type] || 'bg-gray-100 text-gray-600'}`}>
            {source.item_type || 'text'}
          </span>
          {source.source_doc && <span className="truncate text-gray-600">{source.source_doc}</span>}
          {source.page && <span className="text-gray-400 flex-shrink-0">p.{source.page}</span>}
          {source.slide && <span className="text-gray-400 flex-shrink-0">sl.{source.slide}</span>}
          {source.sheet_name && <span className="text-gray-400 flex-shrink-0">{source.sheet_name}</span>}
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <span className="text-gray-400">{Math.round((source.score || 0) * 100)}%</span>
          {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </div>
      </button>
      {open && (
        <div className="px-3 py-2 text-gray-700 leading-relaxed whitespace-pre-wrap bg-white">
          {source.text_preview}
        </div>
      )}
    </div>
  );
}

// ─── Context type badge ───────────────────────────────────────────────────────
const CONTEXT_ICONS = {
  document:       { icon: FileText,      label: 'Document',       cls: 'bg-blue-50 text-blue-700' },
  knowledge_base: { icon: BookOpen,      label: 'Knowledge Base', cls: 'bg-indigo-50 text-indigo-700' },
  reference_chat: { icon: MessageSquare, label: 'Reference Chat', cls: 'bg-violet-50 text-violet-700' },
  screenshot:     { icon: Camera,        label: 'Screenshot',     cls: 'bg-orange-50 text-orange-700' },
  notes:          { icon: StickyNote,    label: 'Notes',          cls: 'bg-yellow-50 text-yellow-700' },
};

function ContextBadge({ contextType }) {
  const conf = CONTEXT_ICONS[contextType];
  if (!conf) return null;
  const Icon = conf.icon;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${conf.cls}`}>
      <Icon size={10} />
      {conf.label}
    </span>
  );
}

// ─── Message bubble ───────────────────────────────────────────────────────────
function MessageBubble({ msg, onSaveNote }) {
  const [showSources, setShowSources] = useState(false);
  const isUser = msg.role === 'user';

  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
      {/* Avatar */}
      <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${
        isUser ? 'bg-indigo-600' : 'bg-white border border-gray-200'
      }`}>
        {isUser ? <User size={14} className="text-white" /> : <Bot size={14} className="text-gray-600" />}
      </div>

      <div className={`flex flex-col gap-1 max-w-[75%] ${isUser ? 'items-end' : 'items-start'}`}>
        <div className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
          isUser
            ? 'bg-indigo-600 text-white rounded-tr-sm'
            : 'bg-white border border-gray-200 text-gray-800 rounded-tl-sm shadow-sm'
        }`}>
          <p className="whitespace-pre-wrap">{msg.content}</p>
        </div>

        {/* Assistant extras */}
        {!isUser && (
          <div className="flex items-center flex-wrap gap-2 px-1">
            {msg.context_type && <ContextBadge contextType={msg.context_type} />}
            {msg.model_used && (
              <span className="text-xs text-gray-400">{msg.model_used.split('/').pop()}</span>
            )}
            {msg.sources?.length > 0 && (
              <button
                onClick={() => setShowSources(v => !v)}
                className="text-xs text-indigo-500 hover:text-indigo-700 underline underline-offset-2"
              >
                {showSources ? 'Hide' : `${msg.sources.length} source${msg.sources.length > 1 ? 's' : ''}`}
              </button>
            )}
            <button
              onClick={() => onSaveNote(msg)}
              className="text-xs text-gray-400 hover:text-gray-600 transition-colors"
              title="Save as note"
            >
              Save note
            </button>
          </div>
        )}

        {/* Sources */}
        {!isUser && showSources && msg.sources?.length > 0 && (
          <div className="w-full space-y-1.5 mt-1">
            {msg.sources.map((s, i) => <SourceCard key={i} source={s} />)}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Create KB modal ──────────────────────────────────────────────────────────
function CreateKBModal({ documentIds, onClose }) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [loading, setLoading] = useState(false);

  const handleCreate = async () => {
    if (!name.trim()) { toast.error('Enter a name'); return; }
    setLoading(true);
    try {
      await createKnowledgeBase(name.trim(), desc.trim() || null, documentIds);
      toast.success(`Knowledge base "${name}" created!`);
      onClose();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to create KB');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm mx-4 p-6 space-y-4">
        <h3 className="font-semibold text-gray-900">Create Knowledge Base</h3>
        <div className="space-y-3">
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Knowledge Base Name"
            className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
            autoFocus
          />
          <input
            type="text"
            value={desc}
            onChange={e => setDesc(e.target.value)}
            placeholder="Description (optional)"
            className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
        </div>
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-900">Cancel</button>
          <button
            onClick={handleCreate}
            disabled={loading || !name.trim()}
            className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2"
          >
            {loading && <Loader2 size={14} className="animate-spin" />}
            Create
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main ChatWorkspace ───────────────────────────────────────────────────────
export default function ChatWorkspace({ onSaveNote }) {
  const { messages, isLoading, sendMessage, chatId, documentsInfo, startNewChat, uploadFiles } = useChat();
  const [selectedModel, setSelectedModel] = useState(null);
  const [showCreateKB, setShowCreateKB] = useState(false);
  const bottomRef = useRef(null);
  const location = useLocation();
  const preloadHandled = useRef(false);

  // Handle navigation from DocumentsPage with a preloaded doc
  useEffect(() => {
    const state = location.state;
    if (!state?.preloadDocId || preloadHandled.current) return;
    preloadHandled.current = true;

    // If we already have a chatId, just note the doc context is being restored separately.
    // The doc was already uploaded; we just need to show a message.
    if (chatId) {
      toast(`Document context: ${state.preloadDocName}. Use "Upload Files" to attach it to this chat.`, { icon: '📄', duration: 5000 });
    }
  }, [location.state, chatId]);

  // Auto-scroll
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleSend = async (question, modelId) => {
    await sendMessage(question, modelId || selectedModel);
  };

  const handleSaveNote = (msg) => {
    onSaveNote?.(msg);
  };

  // Check if any docs are ready (for KB creation button)
  const readyDocs = documentsInfo.filter(d => d.status === 'ready');

  return (
    <div className="flex flex-col h-full">
      {/* Create KB button — shows after docs are indexed */}
      {readyDocs.length > 0 && (
        <div className="px-4 pt-3">
          <button
            onClick={() => setShowCreateKB(true)}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-xl border border-dashed border-indigo-300 text-indigo-600 text-sm hover:bg-indigo-50 transition-colors"
          >
            <BookOpen size={14} />
            Create Knowledge Base from {readyDocs.length} document{readyDocs.length > 1 ? 's' : ''}
          </button>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {/* Empty state */}
        {messages.length === 0 && !isLoading && (
          <div className="flex flex-col items-center justify-center h-full text-center py-16">
            <div className="w-16 h-16 rounded-2xl bg-indigo-50 flex items-center justify-center mb-4">
              <Sparkles size={28} className="text-indigo-400" />
            </div>
            <h3 className="text-lg font-semibold text-gray-800 mb-2">
              {chatId ? 'Chat ready' : 'Start a new chat'}
            </h3>
            <p className="text-gray-500 text-sm max-w-xs">
              {chatId
                ? 'Upload a document, select a knowledge base, or ask a question.'
                : 'Click "New Chat" in the sidebar to begin.'}
            </p>
            {chatId && (
              <div className="mt-6 grid grid-cols-1 gap-2 w-full max-w-xs">
                {[
                  'Summarize the main points',
                  'What are the key findings?',
                  'List action items',
                ].map(s => (
                  <button
                    key={s}
                    onClick={() => handleSend(s)}
                    className="px-4 py-2.5 text-sm text-gray-700 bg-white border border-gray-200 rounded-xl hover:border-indigo-300 hover:text-indigo-600 transition-colors text-left"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Message list */}
        {messages.map((msg, i) => (
          <MessageBubble key={msg.id || i} msg={msg} onSaveNote={handleSaveNote} />
        ))}

        {/* Typing indicator */}
        {isLoading && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-full bg-white border border-gray-200 flex items-center justify-center">
              <Bot size={14} className="text-gray-600" />
            </div>
            <div className="bg-white border border-gray-200 rounded-2xl rounded-tl-sm px-4 py-3 shadow-sm">
              <div className="flex gap-1 items-center h-5">
                {[0, 1, 2].map(i => (
                  <span
                    key={i}
                    className="w-2 h-2 bg-indigo-400 rounded-full animate-bounce"
                    style={{ animationDelay: `${i * 150}ms` }}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="border-t border-gray-100 bg-white">
        <ChatInput onSend={handleSend} disabled={isLoading || !chatId} modelId={selectedModel} />
      </div>

      {/* Create KB modal */}
      {showCreateKB && (
        <CreateKBModal
          documentIds={readyDocs.map(d => d.id)}
          onClose={() => setShowCreateKB(false)}
        />
      )}
    </div>
  );
}
