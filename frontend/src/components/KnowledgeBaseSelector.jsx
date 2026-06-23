import { useState, useEffect } from 'react';
import { Database, X, Check, Loader2, BookOpen } from 'lucide-react';
import { listKnowledgeBases } from '../api/knowledgeBaseApi';
import toast from 'react-hot-toast';

export default function KnowledgeBaseSelector({ onSelect, onClose, currentKbId }) {
  const [kbs, setKbs] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    listKnowledgeBases()
      .then(data => setKbs(data.knowledge_bases || []))
      .catch(() => toast.error('Failed to load knowledge bases'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center">
              <Database size={16} className="text-indigo-600" />
            </div>
            <h2 className="font-semibold text-gray-900">Select Knowledge Base</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 max-h-80 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-indigo-500" />
            </div>
          ) : kbs.length === 0 ? (
            <div className="text-center py-12">
              <BookOpen size={40} className="mx-auto text-gray-300 mb-3" />
              <p className="text-gray-500 text-sm">No knowledge bases yet.</p>
              <p className="text-gray-400 text-xs mt-1">
                Upload a document and click "Create Knowledge Base" after indexing.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {kbs.map(kb => (
                <button
                  key={kb.id}
                  onClick={() => { onSelect(kb); onClose(); }}
                  className={`w-full flex items-center justify-between p-3 rounded-xl border transition-all ${
                    currentKbId === kb.id
                      ? 'border-indigo-300 bg-indigo-50'
                      : 'border-gray-200 hover:border-indigo-200 hover:bg-indigo-50/50'
                  }`}
                >
                  <div className="flex items-center gap-3 text-left">
                    <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center flex-shrink-0">
                      <Database size={14} className="text-indigo-600" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-gray-900">{kb.name}</p>
                      <p className="text-xs text-gray-500">
                        {kb.doc_count} doc{kb.doc_count !== 1 ? 's' : ''} · {kb.total_chunks} chunks
                      </p>
                    </div>
                  </div>
                  {currentKbId === kb.id && (
                    <Check size={16} className="text-indigo-600 flex-shrink-0" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-gray-100 bg-gray-50 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-600 hover:text-gray-900 transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
