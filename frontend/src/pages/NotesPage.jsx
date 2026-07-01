/**
 * NotesPage — full notes workspace.
 * Three note creation modes: AI Generated, User Written, From Existing Notes.
 */
import { useState, useEffect } from 'react';
import {
  StickyNote, Plus, Trash2, Search, Send, Bot, Loader2, X, Edit2, Check,
  Sparkles, PenLine, Layers, FileText,
} from 'lucide-react';
import {
  listNotes, createNote, deleteNote, updateNote, searchNotes,
  chatFromNotes, generateNote, createFromNotes,
} from '../api/notesApi';
import toast from 'react-hot-toast';

// ─── Shared: source_type badge ────────────────────────────────────────────────

function SourceBadge({ type }) {
  const styles = {
    AI_GENERATED:     'bg-purple-50 text-purple-700 border-purple-200',
    USER_CREATED:     'bg-blue-50 text-blue-700 border-blue-200',
    FROM_EXISTING_NOTES: 'bg-green-50 text-green-700 border-green-200',
  };
  const labels = {
    AI_GENERATED: 'AI',
    USER_CREATED: 'Written',
    FROM_EXISTING_NOTES: 'Synthesized',
  };
  return (
    <span className={`text-[10px] border px-1.5 py-0.5 rounded-full font-medium ${styles[type] || 'bg-gray-50 text-gray-500'}`}>
      {labels[type] || type}
    </span>
  );
}

// ─── Note card ────────────────────────────────────────────────────────────────

function NoteCard({ note, onDelete, onUpdate }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await updateNote(note.id, title, content);
      onUpdate(updated);
      setEditing(false);
      toast.success('Note updated');
    } catch { toast.error('Failed to update note'); }
    finally { setSaving(false); }
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        {editing ? (
          <input value={title} onChange={e => setTitle(e.target.value)}
            className="flex-1 text-sm font-semibold text-gray-900 border-b border-indigo-300 focus:outline-none bg-transparent" />
        ) : (
          <h3 className="text-sm font-semibold text-gray-900 truncate flex-1">{note.title}</h3>
        )}
        <div className="flex items-center gap-1.5 ml-2">
          <SourceBadge type={note.source_type} />
          {editing ? (
            <>
              <button onClick={handleSave} disabled={saving}
                className="p-1.5 rounded-lg hover:bg-green-50 text-green-600">
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              </button>
              <button onClick={() => { setEditing(false); setTitle(note.title); setContent(note.content); }}
                className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400">
                <X size={13} />
              </button>
            </>
          ) : (
            <button onClick={() => setEditing(true)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400">
              <Edit2 size={13} />
            </button>
          )}
          <button onClick={() => onDelete(note.id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-400">
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      <div className="px-4 py-3">
        {editing ? (
          <textarea value={content} onChange={e => setContent(e.target.value)} rows={5}
            className="w-full text-sm text-gray-700 bg-gray-50 rounded-xl p-3 resize-none focus:outline-none focus:ring-2 focus:ring-indigo-400 leading-relaxed" />
        ) : (
          <p className="text-sm text-gray-600 leading-relaxed whitespace-pre-wrap line-clamp-6">
            {note.content}
          </p>
        )}
      </div>

      <div className="px-4 pb-3 text-[10px] text-gray-400">
        {new Date(note.created_at).toLocaleString()}
      </div>
    </div>
  );
}

// ─── Create Note Modal ────────────────────────────────────────────────────────

function CreateNoteModal({ notes, onClose, onCreated }) {
  const [mode, setMode] = useState('user'); // 'user' | 'ai' | 'from_notes'
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [prompt, setPrompt] = useState('');
  const [selectedNoteIds, setSelectedNoteIds] = useState([]);
  const [loading, setLoading] = useState(false);

  const toggleNote = (id) => {
    setSelectedNoteIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleCreate = async () => {
    setLoading(true);
    try {
      let result;
      if (mode === 'user') {
        if (!title.trim() || !content.trim()) { toast.error('Title and content required'); return; }
        result = await createNote(title, content);
      } else if (mode === 'ai') {
        if (!prompt.trim()) { toast.error('Describe what the note should be about'); return; }
        result = await generateNote(prompt, title || undefined);
      } else {
        if (!selectedNoteIds.length) { toast.error('Select at least one note'); return; }
        if (!prompt.trim()) { toast.error('Describe the new note'); return; }
        result = await createFromNotes(selectedNoteIds, prompt, title || undefined);
      }
      toast.success('Note created');
      onCreated(result);
      onClose();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to create note');
    } finally { setLoading(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-3xl w-full max-w-xl shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h2 className="text-lg font-bold text-gray-900">Create Note</h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-xl text-gray-400">
            <X size={18} />
          </button>
        </div>

        {/* Mode selector */}
        <div className="flex gap-2 px-6 pt-4">
          {[
            { id: 'user',       icon: PenLine,  label: 'Write it myself' },
            { id: 'ai',         icon: Sparkles, label: 'AI Generated' },
            { id: 'from_notes', icon: Layers,   label: 'From Existing Notes' },
          ].map(({ id, icon: Icon, label }) => (
            <button key={id} onClick={() => setMode(id)}
              className={`flex-1 flex flex-col items-center gap-1.5 py-3 rounded-2xl border text-xs font-medium transition ${
                mode === id
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'border-gray-200 text-gray-600 hover:border-indigo-300 hover:text-indigo-600'
              }`}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="px-6 py-4 space-y-3">
          <input
            placeholder="Title (optional for AI modes)"
            value={title}
            onChange={e => setTitle(e.target.value)}
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />

          {mode === 'user' && (
            <textarea
              placeholder="Write your note here…"
              value={content}
              onChange={e => setContent(e.target.value)}
              rows={7}
              className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none leading-relaxed"
            />
          )}

          {mode === 'ai' && (
            <textarea
              placeholder="Describe what the note should cover, e.g. 'Summarize the key concepts of transformers in ML'…"
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              rows={5}
              className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none leading-relaxed"
            />
          )}

          {mode === 'from_notes' && (
            <>
              <p className="text-xs text-gray-500">Select notes to synthesize from:</p>
              <div className="max-h-40 overflow-y-auto space-y-1 border border-gray-200 rounded-xl p-2">
                {notes.length === 0 && <p className="text-xs text-gray-400 text-center py-2">No notes yet</p>}
                {notes.map(n => (
                  <label key={n.id}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-lg cursor-pointer transition ${
                      selectedNoteIds.includes(n.id) ? 'bg-indigo-50' : 'hover:bg-gray-50'
                    }`}>
                    <input type="checkbox" checked={selectedNoteIds.includes(n.id)} onChange={() => toggleNote(n.id)}
                      className="accent-indigo-600" />
                    <span className="text-sm text-gray-700 truncate">{n.title}</span>
                    <SourceBadge type={n.source_type} />
                  </label>
                ))}
              </div>
              <textarea
                placeholder="What should the new note say? e.g. 'Combine these into a study guide for the exam'…"
                value={prompt}
                onChange={e => setPrompt(e.target.value)}
                rows={3}
                className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none"
              />
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 pb-5">
          <button onClick={onClose}
            className="px-4 py-2 text-sm text-gray-600 border border-gray-200 rounded-xl hover:bg-gray-50">
            Cancel
          </button>
          <button onClick={handleCreate} disabled={loading}
            className="flex items-center gap-2 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            {mode === 'ai' ? 'Generate' : mode === 'from_notes' ? 'Synthesize' : 'Save Note'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Notes chat panel ─────────────────────────────────────────────────────────

function NotesChatPanel() {
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);

  const handleSend = async () => {
    const q = question.trim();
    if (!q || loading) return;
    setMessages(prev => [...prev, { role: 'user', content: q }]);
    setQuestion('');
    setLoading(true);
    try {
      const data = await chatFromNotes(q);
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: data.answer,
        sources: data.sources || [],
      }]);
    } catch { toast.error('Failed to get answer'); }
    finally { setLoading(false); }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-thin">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-center opacity-60">
            <Bot size={32} className="text-indigo-400" />
            <p className="text-sm font-medium text-gray-600">Chat with your notes</p>
            <p className="text-xs text-gray-400">Ask questions and get answers grounded in your saved notes</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`flex gap-2 ${m.role === 'user' ? 'flex-row-reverse' : ''}`}>
            <div className={`w-7 h-7 rounded-full flex items-center justify-center text-white text-xs flex-shrink-0 ${
              m.role === 'user' ? 'bg-indigo-600' : 'bg-gradient-to-br from-indigo-500 to-purple-600'
            }`}>
              {m.role === 'user' ? 'U' : <Bot size={12} />}
            </div>
            <div className={`max-w-[80%] px-3 py-2 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
              m.role === 'user'
                ? 'bg-indigo-600 text-white rounded-tr-sm'
                : 'bg-white border border-gray-100 text-gray-800 rounded-tl-sm shadow-sm'
            }`}>
              {m.content}
              {m.sources?.length > 0 && (
                <div className="mt-2 pt-2 border-t border-gray-100 space-y-1">
                  {m.sources.map((s, j) => (
                    <p key={j} className="text-[10px] text-gray-400">
                      <FileText size={9} className="inline mr-1" />
                      {s.title}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex gap-2">
            <div className="w-7 h-7 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center">
              <Bot size={12} className="text-white" />
            </div>
            <div className="bg-white border border-gray-100 rounded-2xl px-4 py-3 flex items-center gap-1.5 shadow-sm">
              {[0,1,2].map(i => (
                <span key={i} style={{ animationDelay: `${i*0.2}s` }}
                  className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce" />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="p-4 border-t border-gray-100 bg-white">
        <div className="flex items-end gap-2 bg-gray-50 border border-gray-200 focus-within:border-indigo-400 rounded-2xl px-4 py-3 transition">
          <textarea
            rows={1}
            value={question}
            onChange={e => setQuestion(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
            disabled={loading}
            placeholder="Ask a question about your notes…"
            className="flex-1 bg-transparent resize-none text-sm focus:outline-none max-h-32 scrollbar-thin"
            onInput={e => {
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 128)}px`;
            }}
          />
          <button onClick={handleSend} disabled={!question.trim() || loading}
            className="w-8 h-8 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-xl flex items-center justify-center transition">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main NotesPage ───────────────────────────────────────────────────────────

export default function NotesPage() {
  const [notes, setNotes] = useState([]);
  const [loadingNotes, setLoadingNotes] = useState(true);
  const [tab, setTab] = useState('notes');
  const [showCreate, setShowCreate] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searching, setSearching] = useState(false);

  const fetchNotes = async () => {
    setLoadingNotes(true);
    try {
      const data = await listNotes();
      setNotes(data.notes || []);
    } catch { toast.error('Failed to load notes'); }
    finally { setLoadingNotes(false); }
  };

  useEffect(() => { fetchNotes(); }, []);

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this note?')) return;
    try {
      await deleteNote(id);
      setNotes(prev => prev.filter(n => n.id !== id));
      if (searchResults) setSearchResults(prev => prev.filter(r => r.id !== id));
      toast.success('Note deleted');
    } catch { toast.error('Failed to delete'); }
  };

  const handleUpdate = (updated) => {
    setNotes(prev => prev.map(n => n.id === updated.id ? updated : n));
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) { setSearchResults(null); return; }
    setSearching(true);
    try {
      const data = await searchNotes(searchQuery);
      setSearchResults(data.results || []);
    } catch { toast.error('Search failed'); }
    finally { setSearching(false); }
  };

  const displayNotes = searchResults ?? notes;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-50">
      {/* Header */}
      <div className="flex items-center gap-3 px-6 py-4 bg-white border-b border-gray-100 shrink-0">
        <StickyNote className="w-5 h-5 text-indigo-500" />
        <h1 className="text-lg font-bold text-gray-900">Notes</h1>

        <div className="flex gap-1 ml-4 bg-gray-100 rounded-xl p-1">
          {[
            { id: 'notes', label: 'My Notes' },
            { id: 'chat',  label: 'Chat with Notes' },
          ].map(({ id, label }) => (
            <button key={id} onClick={() => setTab(id)}
              className={`px-4 py-1.5 rounded-lg text-sm font-medium transition ${
                tab === id ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'
              }`}>
              {label}
            </button>
          ))}
        </div>

        <div className="ml-auto">
          {tab === 'notes' && (
            <button onClick={() => setShowCreate(true)}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-xl transition">
              <Plus size={16} /> New Note
            </button>
          )}
        </div>
      </div>

      {/* Tab body */}
      {tab === 'notes' ? (
        <div className="flex-1 overflow-y-auto px-6 py-6 scrollbar-thin">
          {/* Search bar */}
          <div className="flex gap-2 mb-6">
            <div className="flex-1 flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-2.5 focus-within:border-indigo-400 transition">
              <Search size={15} className="text-gray-400 shrink-0" />
              <input
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSearch()}
                placeholder="Semantic search across notes…"
                className="flex-1 text-sm focus:outline-none bg-transparent text-gray-700"
              />
              {searchQuery && (
                <button onClick={() => { setSearchQuery(''); setSearchResults(null); }}
                  className="text-gray-400 hover:text-gray-600">
                  <X size={14} />
                </button>
              )}
            </div>
            <button onClick={handleSearch} disabled={searching || !searchQuery.trim()}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-sm rounded-xl transition">
              {searching ? <Loader2 size={14} className="animate-spin" /> : 'Search'}
            </button>
          </div>

          {searchResults !== null && (
            <p className="text-sm text-gray-500 mb-4">
              {searchResults.length} result{searchResults.length !== 1 ? 's' : ''} for "{searchQuery}"
              <button onClick={() => { setSearchResults(null); setSearchQuery(''); }}
                className="ml-2 text-indigo-500 hover:underline text-xs">clear</button>
            </p>
          )}

          {loadingNotes ? (
            <div className="flex justify-center py-12">
              <Loader2 size={24} className="animate-spin text-indigo-400" />
            </div>
          ) : displayNotes.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-4 text-center opacity-60">
              <StickyNote size={40} className="text-indigo-300" />
              <p className="font-medium text-gray-600">No notes yet</p>
              <p className="text-sm text-gray-400">Create your first note to get started</p>
              <button onClick={() => setShowCreate(true)}
                className="mt-2 flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white text-sm rounded-xl">
                <Plus size={14} /> Create Note
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {displayNotes.map(note => (
                <NoteCard key={note.id} note={note} onDelete={handleDelete} onUpdate={handleUpdate} />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-hidden">
          <NotesChatPanel />
        </div>
      )}

      {showCreate && (
        <CreateNoteModal
          notes={notes}
          onClose={() => setShowCreate(false)}
          onCreated={note => { setNotes(prev => [note, ...prev]); }}
        />
      )}
    </div>
  );
}
