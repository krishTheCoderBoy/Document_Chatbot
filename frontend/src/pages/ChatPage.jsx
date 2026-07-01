/**
 * ChatPage — primary chat route (/chat).
 * Reads ?chatId=N from URL to restore a history chat.
 * New chat (no chatId) shows an empty state with Upload/KB options.
 * Streaming is handled by ChatContext per-chat.
 */
import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  Bot, User, Send, Loader, ChevronDown, ChevronUp, Search,
  BookOpen, Cpu, Upload, Database, X, FileText,
  Sparkles, Monitor, Mic, MicOff, Plus, Link2, GitCompare,
  Copy, ThumbsUp, ThumbsDown, RotateCcw, PenLine, ChevronRight, Check,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { submitFeedback, getMyFeedback } from '../api/feedbackApi';
import { useChat } from '../context/ChatContext';
import { searchFiles, transcribeVoice, getModels } from '../api/chatApi';
import { listKnowledgeBases } from '../api/knowledgeBaseApi';
import { getChatHistory } from '../api/chatApi';
import { listProviders } from '../api/providersApi';
import KnowledgeBaseSelector from '../components/KnowledgeBaseSelector';
import ReferenceChatSelector from '../components/ReferenceChatSelector';
import SearchFilesModal from '../components/SearchFilesModal';

// ─── Source card ──────────────────────────────────────────────────────────────

function SourceCard({ src, index }) {
  const [open, setOpen] = useState(false);
  const typeColors = {
    text:  'bg-blue-50 text-blue-600 border-blue-100',
    table: 'bg-green-50 text-green-600 border-green-100',
    code:  'bg-purple-50 text-purple-600 border-purple-100',
    image: 'bg-orange-50 text-orange-600 border-orange-100',
    slide: 'bg-pink-50 text-pink-600 border-pink-100',
  };
  const tc = typeColors[src.item_type] || typeColors.text;
  const loc = [
    src.page && `Page ${src.page}`,
    src.slide && `Slide ${src.slide}`,
    src.sheet_name && `Sheet: ${src.sheet_name}`,
    src.section_hint,
  ].filter(Boolean).join(', ');

  return (
    <div className={`border rounded-xl overflow-hidden text-xs ${tc}`}>
      <button onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:opacity-80">
        <BookOpen className="w-3 h-3 shrink-0" />
        <span className="font-semibold">Source {index + 1}</span>
        {loc && <span className="opacity-70">· {loc}</span>}
        <span className={`ml-auto px-1.5 py-0.5 rounded text-[10px] font-medium capitalize border ${tc}`}>
          {src.item_type}
        </span>
        <span className="opacity-60 text-[10px]">{(src.score * 100).toFixed(0)}%</span>
        {open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
      </button>
      {open && (
        <div className="px-3 pb-3 pt-1 bg-white/60 text-gray-700 leading-relaxed text-[11px] whitespace-pre-wrap border-t">
          {src.text_preview}{src.text_preview?.length >= 300 && <span className="opacity-50">…</span>}
        </div>
      )}
    </div>
  );
}

// ─── Streaming cursor ─────────────────────────────────────────────────────────

function StreamingCursor() {
  return <span className="inline-block w-0.5 h-4 bg-brand-500 animate-pulse ml-0.5 align-middle" />;
}

// ─── Small icon action button ─────────────────────────────────────────────────

function ActionBtn({ icon: Icon, label, onClick, active, activeClass = 'text-brand-600' }) {
  return (
    <button
      onClick={onClick}
      title={label}
      className={`flex items-center justify-center w-6 h-6 rounded-md transition hover:bg-gray-100 ${
        active ? activeClass : 'text-gray-400 hover:text-gray-600'
      }`}
    >
      <Icon className="w-3.5 h-3.5" />
    </button>
  );
}

// ─── Message bubble ───────────────────────────────────────────────────────────

function MessageBubble({ msg, onSaveNote, onEdit, onRegenerate, onContinue }) {
  const isUser = msg.role === 'user';
  const [showSources, setShowSources] = useState(false);
  const [copied, setCopied] = useState(false);
  const [liked, setLiked] = useState(null); // null | 'up' | 'down'
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(msg.content);

  // Load existing vote from server whenever we have a real DB message id
  useEffect(() => {
    const id = msg.id;
    if (!id || String(id).startsWith('b_') || String(id).startsWith('u_') || msg.role !== 'assistant') return;
    getMyFeedback(id).then(data => {
      if (data.vote) setLiked(data.vote);
    }).catch(() => {});
  }, [msg.id, msg.role]);

  const handleVote = async (vote) => {
    // If clicking the already-active button → remove; otherwise → set new vote
    const newVote = liked === vote ? null : vote;
    const prevVote = liked;
    setLiked(newVote); // optimistic update immediately

    if (!msg.id || String(msg.id).startsWith('b_') || String(msg.id).startsWith('u_')) return;

    const apiVote = newVote === null ? 'remove' : newVote;
    try {
      await submitFeedback(msg.id, apiVote, msg.model_used || null);
    } catch {
      setLiked(prevVote); // revert on API error
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(msg.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleEditSave = () => {
    if (onEdit && editText.trim()) onEdit(editText.trim());
    setEditing(false);
  };

  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
      <div className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-white ${
        isUser ? 'bg-brand-600' : 'bg-gradient-to-br from-brand-500 to-indigo-600'
      }`}>
        {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
      </div>

      <div className={`flex flex-col gap-1 max-w-[78%] ${isUser ? 'items-end' : 'items-start'}`}>

        {/* Bubble or inline editor */}
        {editing ? (
          <div className="w-full flex flex-col gap-2">
            <textarea
              value={editText}
              onChange={e => setEditText(e.target.value)}
              rows={3}
              className="w-full px-4 py-3 rounded-2xl border-2 border-brand-400 text-sm text-gray-800 resize-none focus:outline-none"
            />
            <div className="flex gap-2 justify-end">
              <button onClick={() => setEditing(false)}
                className="text-xs px-3 py-1 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50">
                Cancel
              </button>
              <button onClick={handleEditSave}
                className="text-xs px-3 py-1 rounded-lg bg-brand-600 text-white hover:bg-brand-700">
                Send
              </button>
            </div>
          </div>
        ) : (
          <div className={`px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
            isUser
              ? 'bg-brand-600 text-white rounded-tr-sm'
              : 'bg-white border border-gray-100 text-gray-800 shadow-sm rounded-tl-sm'
          }`}>
            {msg.content}
            {msg.streaming && <StreamingCursor />}
          </div>
        )}

        {/* Sources */}
        {!isUser && !msg.streaming && msg.sources?.length > 0 && (
          <div className="w-full">
            <button onClick={() => setShowSources(v => !v)}
              className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-brand-600 mb-1">
              <Search className="w-3 h-3" />
              {msg.sources.length} source{msg.sources.length > 1 ? 's' : ''} referenced
              {showSources ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
            {showSources && (
              <div className="space-y-1.5">
                {msg.sources.map((s, i) => <SourceCard key={i} src={s} index={i} />)}
              </div>
            )}
          </div>
        )}

        {/* ── Action row ── */}
        {!editing && (
          <div className={`flex items-center gap-0.5 mt-0.5 ${isUser ? 'flex-row-reverse' : ''}`}>

            {/* Timestamp */}
            <span className="text-[10px] text-gray-400 mr-1">
              {msg.created_at
                ? new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : 'now'}
            </span>

            {isUser ? (
              /* User message actions: Copy · Edit */
              <>
                <ActionBtn icon={copied ? Check : Copy} label="Copy" onClick={handleCopy} active={copied} />
                {onEdit && !msg.streaming && (
                  <ActionBtn icon={PenLine} label="Edit & resend" onClick={() => { setEditing(true); setEditText(msg.content); }} />
                )}
              </>
            ) : (
              /* Assistant message actions: Like · Dislike · Continue · Copy · Regenerate · Save as note */
              !msg.streaming && (
                <>
                  <ActionBtn icon={ThumbsUp} label="Good response" onClick={() => handleVote('up')} active={liked === 'up'} activeClass="text-green-500" />
                  <ActionBtn icon={ThumbsDown} label="Bad response" onClick={() => handleVote('down')} active={liked === 'down'} activeClass="text-red-400" />
                  <ActionBtn icon={copied ? Check : Copy} label="Copy" onClick={handleCopy} active={copied} />
                  {onContinue && (
                    <ActionBtn icon={ChevronRight} label="Continue response" onClick={() => onContinue(msg)} />
                  )}
                  {onRegenerate && (
                    <ActionBtn icon={RotateCcw} label="Regenerate" onClick={() => onRegenerate(msg)} />
                  )}
                  {onSaveNote && (
                    <ActionBtn icon={BookOpen} label="Save as note" onClick={() => onSaveNote(msg)} />
                  )}
                  {msg.model_used && (
                    <span className="text-[10px] text-gray-400 flex items-center gap-0.5 ml-1">
                      <Cpu className="w-2.5 h-2.5" />{msg.model_used.replace('openrouter/','').split('/').pop()}
                    </span>
                  )}
                </>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Compare message bubble ───────────────────────────────────────────────────

function StreamingCursorInline() {
  return <span className="inline-block w-0.5 h-3.5 bg-indigo-400 animate-pulse ml-0.5 align-middle" />;
}

function CompareSlot({ slot, label, colorClass }) {
  const shortModel = (slot.model_used || label).split('/').pop();
  return (
    <div className="flex-1 min-w-0 flex flex-col border border-gray-100 rounded-2xl overflow-hidden shadow-sm">
      {/* Model name header */}
      <div className={`flex items-center gap-2 px-4 py-2.5 border-b border-gray-100 ${colorClass}`}>
        <Bot className="w-3.5 h-3.5" />
        <span className="text-xs font-semibold truncate">{shortModel}</span>
        {slot.streaming && (
          <span className="ml-auto text-[10px] opacity-70 animate-pulse">generating…</span>
        )}
      </div>
      {/* Response body */}
      <div className="px-4 py-3 bg-white text-sm text-gray-800 leading-relaxed whitespace-pre-wrap flex-1 min-h-[60px]">
        {slot.content || ''}
        {slot.streaming && <StreamingCursorInline />}
      </div>
    </div>
  );
}

function CompareMessageBubble({ msg }) {
  return (
    <div className="flex flex-col gap-2 w-full">
      <div className="flex items-center gap-2 px-1">
        <GitCompare className="w-3.5 h-3.5 text-indigo-400" />
        <span className="text-[11px] font-medium text-indigo-500">Compare Mode</span>
      </div>
      <div className="flex gap-3 w-full">
        <CompareSlot slot={msg.slotA} label={msg.slotA?.model_used || 'Model A'} colorClass="bg-indigo-50 text-indigo-700" />
        <CompareSlot slot={msg.slotB} label={msg.slotB?.model_used || 'Model B'} colorClass="bg-purple-50 text-purple-700" />
      </div>
    </div>
  );
}

// ─── Empty state ──────────────────────────────────────────────────────────────

function EmptyState({ onUpload, onSelectKB }) {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-6 text-center px-4">
      <div className="w-16 h-16 rounded-2xl bg-brand-100 flex items-center justify-center">
        <Sparkles className="w-8 h-8 text-brand-500" />
      </div>
      <div>
        <p className="text-lg font-semibold text-gray-800">Start a conversation</p>
        <p className="text-sm text-gray-500 mt-1">Upload documents or select a knowledge base to get started</p>
      </div>
      <div className="flex gap-3">
        <button onClick={onUpload}
          className="flex items-center gap-2 px-4 py-2.5 bg-brand-600 text-white rounded-xl hover:bg-brand-700 transition text-sm font-medium">
          <Upload className="w-4 h-4" /> Upload Files
        </button>
        <button onClick={onSelectKB}
          className="flex items-center gap-2 px-4 py-2.5 border border-brand-300 text-brand-600 rounded-xl hover:bg-brand-50 transition text-sm font-medium">
          <Database className="w-4 h-4" /> Select Knowledge Base
        </button>
      </div>
    </div>
  );
}

// ─── Context pills ────────────────────────────────────────────────────────────

function ContextPills({ session, onClearDoc, onClearKB, onClearRef, onClearScreenshot }) {
  const pills = [];
  if (session.documentsInfo?.length) {
    session.documentsInfo.forEach(d => {
      pills.push(
        <span key={`doc-${d.id}`}
          className="inline-flex items-center gap-1 bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-full text-[11px]">
          <FileText className="w-3 h-3" />
          {d.name}
          <button onClick={() => onClearDoc(d.id)} className="ml-0.5 hover:text-blue-900">
            <X className="w-3 h-3" />
          </button>
        </span>
      );
    });
  }
  if (session.knowledgeBase) {
    pills.push(
      <span key="kb"
        className="inline-flex items-center gap-1 bg-orange-50 text-orange-700 border border-orange-200 px-2 py-0.5 rounded-full text-[11px]">
        <Database className="w-3 h-3" />
        {session.knowledgeBase.name}
        <button onClick={onClearKB} className="ml-0.5 hover:text-orange-900">
          <X className="w-3 h-3" />
        </button>
      </span>
    );
  }
  if (session.referenceChat) {
    pills.push(
      <span key="ref"
        className="inline-flex items-center gap-1 bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 rounded-full text-[11px]">
        <Link2 className="w-3 h-3" />
        Ref: {session.referenceChat.title || `Chat #${session.referenceChat.id}`}
        <button onClick={onClearRef} className="ml-0.5 hover:text-purple-900">
          <X className="w-3 h-3" />
        </button>
      </span>
    );
  }
  if (session.screenshotText) {
    pills.push(
      <span key="ss"
        className="inline-flex items-center gap-1 bg-green-50 text-green-700 border border-green-200 px-2 py-0.5 rounded-full text-[11px]">
        <Monitor className="w-3 h-3" />
        Screenshot ready
        <button onClick={onClearScreenshot} className="ml-0.5 hover:text-green-900">
          <X className="w-3 h-3" />
        </button>
      </span>
    );
  }
  if (!pills.length) return null;
  return <div className="flex flex-wrap gap-1.5 px-6 py-2 bg-gray-50 border-b border-gray-100">{pills}</div>;
}

// ─── ChatPage ─────────────────────────────────────────────────────────────────

export default function ChatPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const chatIdParam = searchParams.get('chatId');

  const {
    activeChatId, activeSession, startNewChat, loadChat,
    sendMessage, sendCompareMessage, uploadFiles, uploadScreenshot, clearScreenshot,
    selectKnowledgeBase, selectReferenceChat, updateSession,
    isLoading,
  } = useChat();

  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);

  const [question, setQuestion] = useState('');
  const [showKBSelector, setShowKBSelector] = useState(false);
  const [showRefSelector, setShowRefSelector] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [recording, setRecording] = useState(false);
  const mediaRecRef = useRef(null);
  const [modelList, setModelList] = useState([]);
  const [selectedModelId, setSelectedModelId] = useState(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareModelId, setCompareModelId] = useState(null);
  const [chatHistory, setChatHistory] = useState([]);
  const [providerKeys, setProviderKeys] = useState([]);
  const [providerKeyId, setProviderKeyId] = useState(null);

  // On mount: load chat from URL param or start fresh
  useEffect(() => {
    const init = async () => {
      if (chatIdParam) {
        await loadChat(Number(chatIdParam));
      } else if (!activeChatId) {
        const id = await startNewChat();
        navigate(`/chat?chatId=${id}`, { replace: true });
      }
    };
    init();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatIdParam]);

  // Load models
  useEffect(() => {
    getModels().then(d => {
      const models = d.models || [];
      setModelList(models);
      setSelectedModelId(d.default_model || models[0]?.model_id || null);
      // Default compare model = second model in list (different from first)
      setCompareModelId(models[1]?.model_id || models[0]?.model_id || null);
    }).catch(() => {});
  }, []);

  // Load history for reference selector
  useEffect(() => {
    getChatHistory().then(d => setChatHistory(d.chats || [])).catch(() => {});
  }, []);

  // Load the user's own BYOK provider keys (for the "My API Keys" selector option)
  useEffect(() => {
    listProviders().then(d => setProviderKeys((d.keys || []).filter(k => k.is_active))).catch(() => {});
  }, []);

  // Auto-scroll
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeSession?.messages?.length, isLoading]);

  // ─── Handlers ───────────────────────────────────────────────────────────────

  const handleSend = async () => {
    const q = question.trim();
    if (!q || isLoading || !activeChatId) return;
    setQuestion('');
    try {
      if (compareMode && compareModelId && compareModelId !== selectedModelId) {
        await sendCompareMessage(q, selectedModelId, compareModelId);
      } else {
        await sendMessage(q, selectedModelId, providerKeyId);
      }
    } catch (e) {
      toast.error(e.message || 'Failed to send message');
    }
  };

  const handleKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  };

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    let id = activeChatId;
    if (!id) { id = await startNewChat(); navigate(`/chat?chatId=${id}`, { replace: true }); }
    const t = toast.loading(`Uploading ${files.length} file(s)…`);
    try {
      await uploadFiles(files, id);
      toast.success('Files uploaded', { id: t });
    } catch {
      toast.error('Upload failed', { id: t });
    }
    e.target.value = '';
  };

  const handleScreenCapture = async () => {
    let id = activeChatId;
    if (!id) { id = await startNewChat(); navigate(`/chat?chatId=${id}`, { replace: true }); }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = stream.getVideoTracks()[0];
      let blob;
      if (typeof ImageCapture !== 'undefined') {
        const ic = new ImageCapture(track);
        const bitmap = await ic.grabFrame();
        track.stop();
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width; canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
      } else {
        track.stop();
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'image/*';
        input.onchange = async (ev) => {
          const f = ev.target.files[0];
          if (f) await uploadScreenshot(f, id);
        };
        input.click();
        return;
      }
      await uploadScreenshot(blob, id);
      toast.success('Screenshot captured — ask your question');
    } catch (e) {
      if (e.name !== 'NotAllowedError') toast.error('Screenshot failed');
    }
  };

  const handleVoice = async () => {
    if (recording) {
      mediaRecRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      const chunks = [];
      mr.ondataavailable = e => chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const t = toast.loading('Transcribing…');
        try {
          const data = await transcribeVoice(blob);
          setQuestion(data.text || '');
          toast.success('Done', { id: t });
        } catch { toast.error('Transcription failed', { id: t }); }
      };
      mr.start();
      mediaRecRef.current = mr;
      setRecording(true);
      toast.success('Recording… click mic to stop');
    } catch { toast.error('Mic access denied'); }
  };

  const hasContext = activeSession?.documentsInfo?.length > 0 ||
    activeSession?.knowledgeBase || activeSession?.screenshotText;

  // Chat came from workspace — already has context, never show the upload empty state
  const cameFromWorkspace = hasContext && activeSession?.messages?.length === 0;

  const session = activeSession;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">

      {/* Topbar */}
      <div className="flex items-center gap-3 px-6 py-3 bg-white border-b border-gray-100 shrink-0">
        <Sparkles className="w-4 h-4 text-brand-500" />
        <span className="font-semibold text-gray-800 text-sm truncate max-w-xs">
          {session?.title || 'New Chat'}
        </span>

        <div className="ml-auto flex items-center gap-2 flex-wrap justify-end">
          {/* Search files */}
          {session?.documentIds?.length > 0 && (
            <button onClick={() => setShowSearch(true)}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 border border-gray-200 rounded-lg hover:border-brand-400 hover:text-brand-600 transition">
              <Search className="w-3.5 h-3.5" /> Search
            </button>
          )}

          {/* Model A selector */}
          {modelList.length > 0 && (
            <select value={providerKeyId ? '' : (selectedModelId || '')}
              onChange={e => { setProviderKeyId(null); setSelectedModelId(e.target.value); }}
              disabled={!!providerKeyId}
              className={`text-xs border rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-400 bg-white text-gray-700 transition disabled:opacity-40 ${
                compareMode ? 'border-indigo-300' : 'border-gray-200'
              }`}>
              {modelList.map(m => (
                <option key={m.model_id} value={m.model_id}>{m.label || m.model_id}</option>
              ))}
            </select>
          )}

          {/* BYOK: My API Keys selector — only shown once the user has connected a key */}
          {providerKeys.length > 0 && (
            <select value={providerKeyId || ''}
              onChange={e => setProviderKeyId(e.target.value ? Number(e.target.value) : null)}
              title="Use your own API key instead of the application default"
              className="flex items-center text-xs border border-indigo-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 bg-white text-indigo-700 transition">
              <option value="">Application Default</option>
              {providerKeys.map(k => (
                <option key={k.id} value={k.id}>{k.label} — {k.model_name}</option>
              ))}
            </select>
          )}

          {/* Compare toggle */}
          {modelList.length > 1 && (
            <button
              onClick={() => setCompareMode(v => !v)}
              title={compareMode ? 'Disable compare mode' : 'Compare two models'}
              className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border transition font-medium ${
                compareMode
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'border-gray-200 text-gray-500 hover:border-indigo-400 hover:text-indigo-600'
              }`}>
              <GitCompare className="w-3.5 h-3.5" />
              {compareMode ? 'Compare ON' : 'Compare'}
            </button>
          )}

          {/* Model B selector — only in compare mode */}
          {compareMode && modelList.length > 0 && (
            <select value={compareModelId || ''}
              onChange={e => setCompareModelId(e.target.value)}
              className="text-xs border border-purple-300 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-purple-400 bg-white text-purple-700">
              {modelList.map(m => (
                <option key={m.model_id} value={m.model_id}>{m.label || m.model_id}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Context pills */}
      <ContextPills
        session={session}
        onClearDoc={docId => updateSession(activeChatId, {
          documentIds: session.documentIds.filter(id => id !== docId),
          documentsInfo: session.documentsInfo.filter(d => d.id !== docId),
        })}
        onClearKB={() => updateSession(activeChatId, { knowledgeBase: null })}
        onClearRef={() => updateSession(activeChatId, { referenceChat: null })}
        onClearScreenshot={() => clearScreenshot(activeChatId)}
      />

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6 scrollbar-thin">
        {session?.messages?.length === 0 && !isLoading ? (
          cameFromWorkspace ? (
            // Has document/KB context — show a ready-to-chat prompt, not the upload screen
            <div className="flex flex-col items-center justify-center h-full gap-4 text-center px-4">
              <div className="w-14 h-14 rounded-2xl bg-indigo-100 flex items-center justify-center">
                <Bot className="w-7 h-7 text-indigo-500" />
              </div>
              <div>
                <p className="text-base font-semibold text-gray-800">Ready to chat</p>
                <p className="text-sm text-gray-500 mt-1">
                  Context loaded — ask your first question below
                </p>
              </div>
              <div className="flex flex-wrap gap-2 justify-center">
                {["Summarize this document", "What are the key points?", "List any tables or data", "Any conclusions or recommendations?"].map(q => (
                  <button key={q}
                    onClick={() => { setQuestion(q); textareaRef.current?.focus(); }}
                    className="text-xs bg-white border border-gray-200 hover:border-indigo-400 hover:text-indigo-600 px-3 py-1.5 rounded-full transition">
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <EmptyState
              onUpload={() => fileInputRef.current?.click()}
              onSelectKB={() => setShowKBSelector(true)}
            />
          )
        ) : (
          session?.messages?.map((msg, i, arr) =>
            msg.role === 'compare'
              ? <CompareMessageBubble key={msg.id || i} msg={msg} />
              : (
                <MessageBubble key={msg.id || i} msg={msg}
                  onSaveNote={!msg.streaming && msg.role === 'assistant' ? async (m) => {
                    const { createNote } = await import('../api/notesApi');
                    try {
                      await createNote(m.content.slice(0, 60), m.content, activeChatId, m.id);
                      toast.success('Saved as note');
                    } catch { toast.error('Failed to save note'); }
                  } : null}
                  onEdit={msg.role === 'user' ? (newText) => {
                    updateSession(activeChatId, { messages: arr.slice(0, i) });
                    if (compareMode && compareModelId && compareModelId !== selectedModelId) {
                      sendCompareMessage(newText, selectedModelId, compareModelId);
                    } else {
                      sendMessage(newText, selectedModelId, providerKeyId);
                    }
                  } : null}
                  onRegenerate={msg.role === 'assistant' && !msg.streaming ? () => {
                    // Find the preceding user message
                    const userMsg = arr.slice(0, i).reverse().find(m => m.role === 'user');
                    if (userMsg) {
                      updateSession(activeChatId, { messages: arr.slice(0, i) });
                      sendMessage(userMsg.content, selectedModelId, providerKeyId);
                    }
                  } : null}
                  onContinue={msg.role === 'assistant' && !msg.streaming ? () => {
                    sendMessage('Continue from where you left off.', selectedModelId, providerKeyId);
                  } : null}
                />
              )
          )
        )}
        {isLoading && session?.messages?.at(-1)?.role !== 'assistant' && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-brand-500 to-indigo-600 flex items-center justify-center">
              <Bot className="w-4 h-4 text-white" />
            </div>
            <div className="bg-white border border-gray-100 shadow-sm rounded-2xl px-4 py-3 flex items-center gap-1.5">
              {[0, 1, 2].map(i => (
                <span key={i} style={{ animationDelay: `${i * 0.2}s` }}
                  className="w-2 h-2 bg-brand-400 rounded-full animate-bounce" />
              ))}
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Guard message — only when there's genuinely no context at all */}
      {!hasContext && !cameFromWorkspace && session?.messages?.length === 0 && (
        <div className="px-6 py-2 text-center">
          <p className="text-xs text-gray-400">Upload a document or select a KB to enable chat</p>
        </div>
      )}

      {/* Input */}
      <div className="px-6 py-4 bg-white border-t border-gray-100 shrink-0">
        <div className="flex items-end gap-2 bg-gray-50 border border-gray-200 focus-within:border-brand-400 focus-within:shadow-sm rounded-2xl px-4 py-3 transition">

          {/* + menu */}
          <div className="relative">
            <button onClick={() => setShowMenu(v => !v)}
              className="w-8 h-8 rounded-xl flex items-center justify-center text-gray-400 hover:text-brand-600 hover:bg-gray-100 transition">
              <Plus className="w-5 h-5" />
            </button>
            {showMenu && (
              <div className="absolute bottom-11 left-0 w-52 bg-white border border-gray-200 rounded-2xl shadow-lg z-50 overflow-hidden">
                {[
                  { icon: Upload,   label: 'Upload Files',      action: () => fileInputRef.current?.click() },
                  { icon: Monitor,  label: 'Capture Screen',    action: handleScreenCapture },
                  { icon: Database, label: 'Knowledge Base',    action: () => setShowKBSelector(true) },
                  { icon: Link2,    label: 'Reference Chat',    action: () => setShowRefSelector(true) },
                  { icon: Search,   label: 'Search Files',      action: () => setShowSearch(true) },
                ].map(({ icon: Icon, label, action }) => (
                  <button key={label} onClick={() => { action(); setShowMenu(false); }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 hover:bg-gray-50 text-sm text-gray-700 transition">
                    <Icon className="w-4 h-4 text-brand-500" />
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <input ref={fileInputRef} type="file" multiple className="hidden"
            onChange={handleFileUpload}
            accept=".pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.md,.png,.jpg,.jpeg" />

          <textarea
            ref={textareaRef}
            rows={1}
            value={question}
            onChange={e => setQuestion(e.target.value)}
            onKeyDown={handleKey}
            disabled={isLoading}
            placeholder={hasContext || cameFromWorkspace ? 'Ask a question… (Enter to send)' : 'Upload a file or select a KB to start…'}
            className="flex-1 bg-transparent resize-none text-sm text-gray-800 placeholder-gray-400 focus:outline-none max-h-40 scrollbar-thin"
            style={{ minHeight: '24px' }}
            onInput={e => {
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
            }}
          />

          {/* Voice */}
          <button onClick={handleVoice} disabled={isLoading}
            className={`shrink-0 w-8 h-8 rounded-xl flex items-center justify-center transition ${
              recording
                ? 'bg-red-100 text-red-600 animate-pulse'
                : 'text-gray-400 hover:text-brand-600 hover:bg-gray-100'
            } disabled:opacity-40`}>
            {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          {/* Send */}
          <button onClick={handleSend}
            disabled={!question.trim() || isLoading || !activeChatId || (!hasContext && !cameFromWorkspace)}
            className="shrink-0 w-9 h-9 bg-brand-600 hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl flex items-center justify-center transition">
            {isLoading
              ? <Loader className="w-4 h-4 animate-spin" />
              : <Send className="w-4 h-4" />}
          </button>
        </div>
        <p className="text-[10px] text-gray-400 mt-2 text-center">
          Answers are grounded in your documents. Verify important information.
        </p>
      </div>

      {/* Modals */}
      {showKBSelector && (
        <KnowledgeBaseSelector
          onSelect={async (kb) => { await selectKnowledgeBase(kb); setShowKBSelector(false); }}
          onClose={() => setShowKBSelector(false)}
        />
      )}
      {showRefSelector && (
        <ReferenceChatSelector
          chats={chatHistory.filter(c => c.id !== activeChatId)}
          onSelect={async (ref) => { await selectReferenceChat(ref); setShowRefSelector(false); }}
          onClose={() => setShowRefSelector(false)}
        />
      )}
      {showSearch && activeChatId && (
        <SearchFilesModal
          chatId={activeChatId}
          onClose={() => setShowSearch(false)}
        />
      )}
    </div>
  );
}
