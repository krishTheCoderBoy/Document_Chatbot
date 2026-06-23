import { useState, useEffect } from 'react';
import {
  StickyNote, Plus, Trash2, Search, Send, Bot,
  Loader2, X, Edit2, Check,
} from 'lucide-react';
import { listNotes, createNote, deleteNote, updateNote, searchNotes, chatFromNotes } from '../api/notesApi';
import toast from 'react-hot-toast';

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
    } catch {
      toast.error('Failed to update note');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        {editing ? (
          <input
            value={title}
            onChange={e => setTitle(e.target.value)}
            className="flex-1 text-sm font-semibold text-gray-900 border-b border-indigo-300 focus:outline-none bg-transparent"
          />
        ) : (
          <h3 className="text-sm font-semibold text-gray-900 truncate flex-1">{note.title}</h3>
        )}
        <div className="flex items-center gap-1 ml-2">
          {editing ? (
            <>
              <button onClick={handleSave} disabled={saving} className="p-1.5 rounded-lg hover:bg-green-50 text-green-600">
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              </button>
              <button onClick={() => { setEditing(false); setTitle(note.title); setContent(note.content); }} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400">
                <X size={13} />
              </button>
            </>
          ) : (
            <>
              <button onClick={() => setEditing(true)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400">
                <Edit2 size={13} />
              </button>
              <button onClick={() => onDelete(note.id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-400">
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>
      </div>
      <div className="px-4 py-3">
        {editing ? (
          <textarea
            value={content}
            onChange={e => setContent(e.target.value)}
            rows={4}
            className="w-full text-sm text-gray-700 resize-none focus:outline-none"
          />
        ) : (
          <p className="text-sm text-gray-700 leading-relaxed line-clamp-4 whitespace-pre-wrap">{note.content}</p>
        )}
        <p className="text-xs text-gray-400 mt-2">
          {new Date(note.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
        </p>
      </div>
    </div>
  );
}

// ─── Create note modal ────────────────────────────────────────────────────────
function CreateNoteModal({ onClose, onCreate }) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  const handleCreate = async () => {
    if (!content.trim()) { toast.error('Note content is required'); return; }
    setSaving(true);
    try {
      const note = await createNote(title || 'Untitled Note', content);
      onCreate(note);
      toast.success('Note saved!');
      onClose();
    } catch {
      toast.error('Failed to save note');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <h2 className="font-semibold text-gray-900">New Note</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500"><X size={16} /></button>
        </div>
        <div className="p-5 space-y-3">
          <input
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="Note title…"
            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
            autoFocus
          />
          <textarea
            value={content}
            onChange={e => setContent(e.target.value)}
            placeholder="Note content…"
            rows={6}
            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none"
          />
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-900">Cancel</button>
          <button
            onClick={handleCreate}
            disabled={saving || !content.trim()}
            className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            Save Note
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Notes Chat panel ─────────────────────────────────────────────────────────
function NotesChat() {
  const [question, setQuestion] = useState('');
  const [chatMessages, setChatMessages] = useState([]);
  const [loading, setLoading] = useState(false);

  const handleSend = async () => {
    if (!question.trim()) return;
    const q = question.trim();
    setQuestion('');
    setChatMessages(prev => [...prev, { role: 'user', content: q }]);
    setLoading(true);
    try {
      const resp = await chatFromNotes(q);
      setChatMessages(prev => [...prev, { role: 'assistant', content: resp.answer, sources: resp.sources }]);
    } catch {
      setChatMessages(prev => [...prev, { role: 'assistant', content: 'Failed to get answer from notes.' }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {chatMessages.length === 0 && (
          <div className="text-center py-12 text-gray-400">
            <Bot size={32} className="mx-auto mb-2 opacity-50" />
            <p className="text-sm">Ask questions from your notes</p>
          </div>
        )}
        {chatMessages.map((m, i) => (
          <div key={i} className={`flex gap-2 ${m.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}>
            <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${m.role === 'user' ? 'bg-indigo-600' : 'bg-gray-100'}`}>
              {m.role === 'user' ? <span className="text-white text-xs font-bold">U</span> : <Bot size={13} className="text-gray-600" />}
            </div>
            <div className={`max-w-[80%] px-4 py-3 rounded-2xl text-sm ${m.role === 'user' ? 'bg-indigo-600 text-white rounded-tr-sm' : 'bg-white border border-gray-200 text-gray-800 rounded-tl-sm'}`}>
              <p className="whitespace-pre-wrap">{m.content}</p>
              {m.sources?.length > 0 && (
                <div className="mt-2 pt-2 border-t border-gray-100 space-y-1">
                  {m.sources.map((s, j) => (
                    <p key={j} className="text-xs text-gray-400">• {s.title}: {s.excerpt?.slice(0, 100)}…</p>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex gap-2">
            <div className="w-7 h-7 rounded-full bg-gray-100 flex items-center justify-center">
              <Bot size={13} className="text-gray-600" />
            </div>
            <div className="bg-white border border-gray-200 rounded-2xl rounded-tl-sm px-4 py-3">
              <Loader2 size={14} className="animate-spin text-indigo-500" />
            </div>
          </div>
        )}
      </div>
      <div className="border-t border-gray-100 p-3">
        <div className="flex gap-2">
          <input
            value={question}
            onChange={e => setQuestion(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSend()}
            placeholder="Ask from your notes…"
            className="flex-1 px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
          <button
            onClick={handleSend}
            disabled={loading || !question.trim()}
            className="px-3 py-2.5 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-50"
          >
            <Send size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main NotesPage ───────────────────────────────────────────────────────────
export default function NotesPage() {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [activeTab, setActiveTab] = useState('notes'); // notes | chat

  useEffect(() => {
    listNotes()
      .then(data => setNotes(data.notes || []))
      .catch(() => toast.error('Failed to load notes'))
      .finally(() => setLoading(false));
  }, []);

  const handleSearch = async () => {
    if (!searchQuery.trim()) { setSearchResults(null); return; }
    setSearching(true);
    try {
      const data = await searchNotes(searchQuery);
      setSearchResults(data.results || []);
    } catch {
      toast.error('Search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleDelete = async (noteId) => {
    try {
      await deleteNote(noteId);
      setNotes(prev => prev.filter(n => n.id !== noteId));
      toast.success('Note deleted');
    } catch {
      toast.error('Failed to delete note');
    }
  };

  const handleUpdate = (updated) => {
    setNotes(prev => prev.map(n => n.id === updated.id ? updated : n));
  };

  const displayedNotes = searchResults ?? notes;

  return (
    <div className="flex h-full bg-gray-50">
      {/* Notes panel */}
      <div className="flex-1 flex flex-col h-full">
        {/* Header */}
        <div className="bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <StickyNote size={20} className="text-indigo-600" />
            <h1 className="text-lg font-bold text-gray-900">Notes</h1>
            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 text-xs font-medium">{notes.length}</span>
          </div>
          <div className="flex items-center gap-2">
            {/* Tab switcher */}
            <div className="flex rounded-xl border border-gray-200 overflow-hidden">
              <button
                onClick={() => setActiveTab('notes')}
                className={`px-3 py-1.5 text-xs font-medium transition-colors ${activeTab === 'notes' ? 'bg-indigo-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              >
                Notes
              </button>
              <button
                onClick={() => setActiveTab('chat')}
                className={`px-3 py-1.5 text-xs font-medium transition-colors ${activeTab === 'chat' ? 'bg-indigo-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              >
                Chat
              </button>
            </div>
            <button
              onClick={() => setShowCreate(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 text-white text-xs font-medium rounded-xl hover:bg-indigo-700 transition-colors"
            >
              <Plus size={13} />
              New Note
            </button>
          </div>
        </div>

        {activeTab === 'notes' ? (
          <>
            {/* Search bar */}
            <div className="px-6 py-3 border-b border-gray-100">
              <div className="flex gap-2">
                <div className="flex-1 flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-3 py-2">
                  <Search size={14} className="text-gray-400" />
                  <input
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleSearch()}
                    placeholder="Search notes…"
                    className="flex-1 text-sm focus:outline-none text-gray-700"
                  />
                  {searchQuery && (
                    <button onClick={() => { setSearchQuery(''); setSearchResults(null); }} className="text-gray-400 hover:text-gray-600">
                      <X size={13} />
                    </button>
                  )}
                </div>
                <button
                  onClick={handleSearch}
                  disabled={searching || !searchQuery.trim()}
                  className="px-3 py-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-50"
                >
                  {searching ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
                </button>
              </div>
            </div>

            {/* Notes grid */}
            <div className="flex-1 overflow-y-auto p-6">
              {loading ? (
                <div className="flex items-center justify-center py-16">
                  <Loader2 size={24} className="animate-spin text-indigo-400" />
                </div>
              ) : displayedNotes.length === 0 ? (
                <div className="text-center py-16">
                  <StickyNote size={48} className="mx-auto text-gray-300 mb-4" />
                  <p className="text-gray-500">
                    {searchResults ? `No notes found for "${searchQuery}"` : 'No notes yet. Save AI answers as notes!'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {displayedNotes.map(note => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      onDelete={handleDelete}
                      onUpdate={handleUpdate}
                    />
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <NotesChat />
        )}
      </div>

      {/* Create modal */}
      {showCreate && (
        <CreateNoteModal
          onClose={() => setShowCreate(false)}
          onCreate={(note) => setNotes(prev => [note, ...prev])}
        />
      )}
    </div>
  );
}
