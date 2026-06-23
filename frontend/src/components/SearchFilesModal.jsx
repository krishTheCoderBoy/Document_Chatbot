import { useState } from 'react';
import { Search, X, FileText, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { searchFiles } from '../api/chatApi';

const TYPE_COLORS = {
  text: 'bg-blue-100 text-blue-700',
  table: 'bg-green-100 text-green-700',
  code: 'bg-orange-100 text-orange-700',
  image: 'bg-purple-100 text-purple-700',
  slide: 'bg-pink-100 text-pink-700',
};

export default function SearchFilesModal({ chatId, onClose }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [searched, setSearched] = useState(false);

  const handleSearch = async () => {
    if (!query.trim()) return;
    setLoading(true);
    setSearched(false);
    try {
      const data = await searchFiles(chatId, query.trim());
      setResults(data.results || []);
      setSearched(true);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
              <Search size={16} className="text-blue-600" />
            </div>
            <h2 className="font-semibold text-gray-900">Search Uploaded Files</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500">
            <X size={16} />
          </button>
        </div>

        <div className="p-4">
          <div className="flex gap-2">
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSearch()}
              placeholder="e.g. revenue information, employee benefits..."
              className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
              autoFocus
            />
            <button
              onClick={handleSearch}
              disabled={loading || !query.trim()}
              className="px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {loading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
              Search
            </button>
          </div>
        </div>

        <div className="px-4 pb-4 max-h-96 overflow-y-auto">
          {loading && (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-blue-500" />
            </div>
          )}

          {searched && results.length === 0 && (
            <div className="text-center py-12">
              <FileText size={40} className="mx-auto text-gray-300 mb-3" />
              <p className="text-gray-500 text-sm">No results found for "{query}"</p>
            </div>
          )}

          {results.length > 0 && (
            <div className="space-y-3">
              {results.map((r, i) => (
                <div key={i} className="border border-gray-200 rounded-xl overflow-hidden">
                  <button
                    onClick={() => setExpanded(expanded === i ? null : i)}
                    className="w-full flex items-center justify-between p-3 hover:bg-gray-50 transition-colors"
                  >
                    <div className="flex items-center gap-3 text-left min-w-0">
                      <span className={`text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0 ${TYPE_COLORS[r.item_type] || 'bg-gray-100 text-gray-600'}`}>
                        {r.item_type}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-gray-700 truncate">{r.document_name}</p>
                        {r.page && <p className="text-xs text-gray-400">Page {r.page}</p>}
                        {r.slide && <p className="text-xs text-gray-400">Slide {r.slide}</p>}
                        {r.sheet_name && <p className="text-xs text-gray-400">Sheet: {r.sheet_name}</p>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span className="text-xs text-gray-400">{Math.round(r.score * 100)}%</span>
                      {expanded === i ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </div>
                  </button>
                  {expanded === i && (
                    <div className="px-3 pb-3 pt-1 border-t border-gray-100 bg-gray-50">
                      <p className="text-xs text-gray-700 leading-relaxed whitespace-pre-wrap">{r.text_preview}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-3 border-t border-gray-100 bg-gray-50 flex justify-end">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-900">Close</button>
        </div>
      </div>
    </div>
  );
}
