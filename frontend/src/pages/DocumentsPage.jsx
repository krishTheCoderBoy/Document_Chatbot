/**
 * Doc AI Workspace — homepage.
 *
 * Two independent sections:
 *  1. Documents — uploaded files, status, Create KB / Chat actions
 *  2. Knowledge Bases — separate entity list with Update (append) capability
 *
 * Workflow per document:
 *   Upload → Processing → Ready → Create KB → KB ready → Chat enabled
 *
 * Updating a KB appends new document vectors; never rebuilds from scratch.
 * Active chats referencing knowledge_base_id always query the latest index.
 */
import { useState, useEffect, useCallback, useRef } from "react";
import { useDropzone } from "react-dropzone";
import { useNavigate } from "react-router-dom";
import api from "../api/client";
import toast from "react-hot-toast";
import {
  Upload, FileText, FileSpreadsheet, Presentation, Image,
  Trash2, MessageSquare, Clock, CheckCircle, XCircle, Loader,
  FilePlus, Database, Lock, ChevronDown, ChevronUp, Plus, RefreshCw,
} from "lucide-react";
import {
  createKnowledgeBase, listKnowledgeBases, deleteKnowledgeBase,
  getKBForDocument, uploadDocumentToKB, addDocumentToKB,
} from "../api/knowledgeBaseApi";
import { createChatFromDocument } from "../api/chatApi";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const EXT_ICONS = {
  ".pdf":   <FileText className="w-5 h-5 text-red-500" />,
  ".docx":  <FileText className="w-5 h-5 text-blue-500" />,
  ".doc":   <FileText className="w-5 h-5 text-blue-500" />,
  ".xlsx":  <FileSpreadsheet className="w-5 h-5 text-green-600" />,
  ".xls":   <FileSpreadsheet className="w-5 h-5 text-green-600" />,
  ".pptx":  <Presentation className="w-5 h-5 text-orange-500" />,
  ".ppt":   <Presentation className="w-5 h-5 text-orange-500" />,
  ".csv":   <FileSpreadsheet className="w-5 h-5 text-teal-500" />,
  ".png":   <Image className="w-5 h-5 text-purple-500" />,
  ".jpg":   <Image className="w-5 h-5 text-purple-500" />,
  ".jpeg":  <Image className="w-5 h-5 text-purple-500" />,
};
function getIcon(name) {
  const ext = "." + name.split(".").pop().toLowerCase();
  return EXT_ICONS[ext] || <FileText className="w-5 h-5 text-gray-500" />;
}

function StatusBadge({ status }) {
  const map = {
    processing: { cls: "bg-yellow-100 text-yellow-700", icon: <Loader className="w-3 h-3 animate-spin" />, label: "Processing…" },
    ready:      { cls: "bg-green-100 text-green-700",   icon: <CheckCircle className="w-3 h-3" />,          label: "Ready" },
    error:      { cls: "bg-red-100 text-red-600",       icon: <XCircle className="w-3 h-3" />,              label: "Error" },
  };
  const s = map[status] || map.processing;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${s.cls}`}>
      {s.icon} {s.label}
    </span>
  );
}

// ─── Document card ────────────────────────────────────────────────────────────

function DocCard({ doc, docKB, onDelete, onCreateKB, onChat, creatingKB, startingChat }) {
  const isReady = doc.status === "ready";
  const hasKB = !!docKB;
  const kbBuilding = hasKB && docKB.total_chunks === 0;

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 flex items-start gap-4 hover:shadow-md transition-shadow duration-200">
      <div className="p-3 bg-gray-50 rounded-xl flex-shrink-0">{getIcon(doc.original_name)}</div>

      <div className="flex-1 min-w-0">
        <p className="font-semibold text-gray-800 truncate">{doc.original_name}</p>
        <div className="flex flex-wrap items-center gap-2 mt-1.5">
          <StatusBadge status={doc.status} />
          {doc.file_format && <span className="text-xs text-gray-400 uppercase">{doc.file_format.replace(".", "")}</span>}
          {doc.total_chunks > 0 && <span className="text-xs text-gray-400">{doc.total_chunks} chunks</span>}
          <span className="text-xs text-gray-300 flex items-center gap-1">
            <Clock className="w-3 h-3" />{new Date(doc.created_at).toLocaleDateString()}
          </span>
        </div>
        {doc.error_msg && <p className="text-xs text-red-500 mt-1 truncate">{doc.error_msg}</p>}

        {isReady && hasKB && (
          <div className="mt-2 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-indigo-500" />
            <span className="text-xs text-indigo-600 font-medium">
              {kbBuilding ? `Building: ${docKB.name}…` : `KB: ${docKB.name}`}
            </span>
            {kbBuilding
              ? <Loader className="w-3 h-3 animate-spin text-indigo-400" />
              : <CheckCircle className="w-3 h-3 text-green-500" />}
          </div>
        )}
        {isReady && !hasKB && (
          <p className="mt-2 text-xs text-amber-600 flex items-center gap-1">
            <Lock className="w-3 h-3" /> Create a Knowledge Base to enable chat
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2 flex-shrink-0">
        {isReady && (
          <>
            {/* Chat — enabled only after KB is ready */}
            <div className="relative group">
              <button
                onClick={() => hasKB && !kbBuilding && onChat(doc)}
                disabled={!hasKB || kbBuilding || startingChat === doc.id}
                className={`flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-xl transition w-full justify-center ${
                  hasKB && !kbBuilding
                    ? "bg-indigo-600 hover:bg-indigo-700 text-white"
                    : "bg-gray-100 text-gray-400 cursor-not-allowed"
                } disabled:opacity-60`}
              >
                {startingChat === doc.id
                  ? <Loader className="w-3.5 h-3.5 animate-spin" />
                  : <MessageSquare className="w-3.5 h-3.5" />}
                Chat
              </button>
              {(!hasKB || kbBuilding) && (
                <div className="absolute right-0 top-full mt-1 w-52 bg-gray-800 text-white text-xs rounded-xl px-3 py-2 opacity-0 group-hover:opacity-100 transition-opacity z-10 pointer-events-none">
                  {kbBuilding ? "Knowledge Base is still building…" : "Create a Knowledge Base first"}
                </div>
              )}
            </div>

            {/* Create KB */}
            <div className="relative group">
              <button
                onClick={() => !hasKB && onCreateKB(doc)}
                disabled={hasKB || creatingKB === doc.id}
                className={`flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-xl transition w-full justify-center ${
                  hasKB
                    ? "border border-gray-200 text-gray-400 cursor-not-allowed"
                    : "border border-indigo-300 text-indigo-700 hover:bg-indigo-50"
                } disabled:opacity-60`}
              >
                {creatingKB === doc.id
                  ? <Loader className="w-3.5 h-3.5 animate-spin" />
                  : <Database className="w-3.5 h-3.5" />}
                {hasKB ? "KB Created" : "Create KB"}
              </button>
              {hasKB && (
                <div className="absolute right-0 top-full mt-1 w-52 bg-gray-800 text-white text-xs rounded-xl px-3 py-2 opacity-0 group-hover:opacity-100 transition-opacity z-10 pointer-events-none">
                  Knowledge Base already created for this document
                </div>
              )}
            </div>
          </>
        )}
        <button
          onClick={() => onDelete(doc.id, doc.original_name)}
          className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition self-center"
          title="Delete document"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

// ─── Update KB modal ──────────────────────────────────────────────────────────

function UpdateKBModal({ kb, allDocs, onClose, onUpdated }) {
  const [tab, setTab] = useState("upload");   // "upload" | "existing"
  const [uploading, setUploading] = useState(false);
  const [addingDocId, setAddingDocId] = useState(null);
  const fileInputRef = useRef(null);

  // Docs already in KB
  const kbDocIds = new Set((kb.documents || []).map(d => d.id));
  // Ready docs NOT already in this KB
  const availableDocs = allDocs.filter(d => d.status === "ready" && !kbDocIds.has(d.id));

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true);
    const t = toast.loading(`Uploading ${files.length} file(s) into ${kb.name}…`);
    try {
      for (const file of files) {
        await uploadDocumentToKB(kb.id, file);
      }
      toast.success(`File(s) queued for processing — KB will update automatically`, { id: t });
      onUpdated();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Upload failed", { id: t });
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleAddExisting = async (doc) => {
    setAddingDocId(doc.id);
    try {
      await addDocumentToKB(kb.id, doc.id);
      toast.success(`${doc.original_name} added to ${kb.name}`);
      onUpdated();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to add document");
    } finally {
      setAddingDocId(null);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div>
            <h2 className="text-base font-bold text-gray-900">Update Knowledge Base</h2>
            <p className="text-xs text-gray-500 mt-0.5">{kb.name}</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-xl text-gray-400 text-lg leading-none">×</button>
        </div>

        {/* Tab switcher */}
        <div className="flex gap-1 mx-6 mt-4 bg-gray-100 rounded-xl p-1">
          {[
            { id: "upload",   label: "Upload New File" },
            { id: "existing", label: "Add Existing Doc" },
          ].map(({ id, label }) => (
            <button key={id} onClick={() => setTab(id)}
              className={`flex-1 py-2 rounded-lg text-sm font-medium transition ${
                tab === id ? "bg-white text-indigo-700 shadow-sm" : "text-gray-500 hover:text-gray-700"
              }`}>
              {label}
            </button>
          ))}
        </div>

        <div className="px-6 py-4">
          {tab === "upload" ? (
            <div>
              <p className="text-sm text-gray-600 mb-3">
                Upload a new file — it will be extracted and its vectors appended to the existing KB index.
                Active chats using this KB will immediately see the new content.
              </p>
              <input ref={fileInputRef} type="file" multiple className="hidden"
                onChange={handleFileUpload}
                accept=".pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.md,.png,.jpg,.jpeg" />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="w-full flex items-center justify-center gap-2 py-3 border-2 border-dashed border-indigo-300 rounded-2xl text-indigo-600 hover:bg-indigo-50 transition disabled:opacity-50">
                {uploading ? <Loader className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                {uploading ? "Uploading…" : "Click to choose file(s)"}
              </button>
            </div>
          ) : (
            <div>
              <p className="text-sm text-gray-600 mb-3">
                Select from your already-processed documents to append to this KB.
              </p>
              {availableDocs.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-4">
                  No other ready documents available
                </p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {availableDocs.map(doc => (
                    <div key={doc.id}
                      className="flex items-center gap-3 px-3 py-2.5 bg-gray-50 rounded-xl">
                      <div className="flex-shrink-0">{getIcon(doc.original_name)}</div>
                      <span className="flex-1 text-sm text-gray-700 truncate">{doc.original_name}</span>
                      <button
                        onClick={() => handleAddExisting(doc)}
                        disabled={addingDocId === doc.id}
                        className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs rounded-lg transition disabled:opacity-50">
                        {addingDocId === doc.id ? <Loader className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Current documents */}
        <div className="px-6 pb-5">
          <p className="text-xs font-semibold text-gray-500 uppercase mb-2">Current documents in this KB</p>
          <div className="space-y-1">
            {(kb.documents || []).map(d => (
              <div key={d.id} className="flex items-center gap-2 text-xs text-gray-600">
                <CheckCircle className="w-3 h-3 text-green-500 flex-shrink-0" />
                {d.name}
              </div>
            ))}
            {(!kb.documents || kb.documents.length === 0) && (
              <p className="text-xs text-gray-400">No documents yet</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Knowledge Base card ──────────────────────────────────────────────────────

function KBCard({ kb, allDocs, onDelete, onUpdated }) {
  const [expanded, setExpanded] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const isBuilding = kb.total_chunks === 0 && kb.doc_count > 0;

  return (
    <>
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="flex items-center gap-4 px-5 py-4">
          {/* KB icon */}
          <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center flex-shrink-0">
            <Database className="w-5 h-5 text-indigo-600" />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <p className="font-semibold text-gray-800 truncate">{kb.name}</p>
              {isBuilding && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700">
                  <Loader className="w-2.5 h-2.5 animate-spin" /> Building
                </span>
              )}
              {!isBuilding && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">
                  <CheckCircle className="w-2.5 h-2.5" /> Ready
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 mt-0.5">
              <span className="text-xs text-gray-500">{kb.doc_count} document{kb.doc_count !== 1 ? "s" : ""}</span>
              {kb.total_chunks > 0 && <span className="text-xs text-gray-400">{kb.total_chunks} chunks</span>}
              <span className="text-xs text-gray-300">Updated {new Date(kb.updated_at).toLocaleDateString()}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {/* Update KB */}
            <button
              onClick={() => setShowUpdateModal(true)}
              className="flex items-center gap-1.5 px-3 py-2 border border-indigo-300 text-indigo-700 hover:bg-indigo-50 text-sm font-medium rounded-xl transition"
              title="Add documents to this KB"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Update
            </button>

            {/* Expand / collapse documents */}
            <button
              onClick={() => setExpanded(v => !v)}
              className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition"
              title={expanded ? "Hide documents" : "Show documents"}
            >
              {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {/* Delete KB */}
            <button
              onClick={() => onDelete(kb)}
              className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition"
              title="Delete knowledge base"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Expanded document list */}
        {expanded && (
          <div className="border-t border-gray-100 px-5 py-3 bg-gray-50">
            {(kb.documents || []).length === 0 ? (
              <p className="text-xs text-gray-400">No documents indexed yet</p>
            ) : (
              <div className="space-y-1.5">
                {(kb.documents || []).map(d => (
                  <div key={d.id} className="flex items-center gap-2 text-xs text-gray-600">
                    <div className="w-5 h-5 flex-shrink-0">{getIcon(d.name)}</div>
                    <span className="truncate">{d.name}</span>
                    <span className={`ml-auto px-1.5 py-0.5 rounded-full text-[10px] font-medium ${
                      d.status === "ready" ? "bg-green-100 text-green-600" : "bg-yellow-100 text-yellow-600"
                    }`}>
                      {d.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {showUpdateModal && (
        <UpdateKBModal
          kb={kb}
          allDocs={allDocs}
          onClose={() => setShowUpdateModal(false)}
          onUpdated={() => { setShowUpdateModal(false); onUpdated(); }}
        />
      )}
    </>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function DocumentsPage() {
  const [docs, setDocs] = useState([]);
  const [kbs, setKBs] = useState([]);
  const [uploading, setUploading] = useState(false);
  // Map of document_id → KB object (or null)
  const [docKBMap, setDocKBMap] = useState({});
  const [creatingKB, setCreatingKB] = useState(null);
  const [startingChat, setStartingChat] = useState(null);
  const navigate = useNavigate();

  // ─── Fetch ─────────────────────────────────────────────────────────────────

  const fetchKBs = useCallback(async () => {
    try {
      const data = await listKnowledgeBases();
      setKBs(data.knowledge_bases || []);
    } catch {
      // silently ignore
    }
  }, []);

  const fetchKBStatuses = useCallback(async (docIds) => {
    const results = await Promise.allSettled(
      docIds.map(id => getKBForDocument(id).then(d => ({ id, kb: d.kb })))
    );
    setDocKBMap(prev => {
      const next = { ...prev };
      results.forEach(r => {
        if (r.status === "fulfilled") next[r.value.id] = r.value.kb;
      });
      return next;
    });
  }, []);

  const fetchDocs = useCallback(async () => {
    try {
      const { data } = await api.get("/documents/");
      setDocs(data);
      const readyIds = data.filter(d => d.status === "ready").map(d => d.id);
      if (readyIds.length) fetchKBStatuses(readyIds);
    } catch {
      toast.error("Failed to load documents");
    }
  }, [fetchKBStatuses]);

  const refreshAll = useCallback(() => {
    fetchDocs();
    fetchKBs();
  }, [fetchDocs, fetchKBs]);

  useEffect(() => {
    refreshAll();
    const interval = setInterval(() => {
      setDocs(prev => {
        const anyProcessing = prev.some(d => d.status === "processing");
        const anyKBBuilding = Object.values(docKBMap).some(kb => kb && kb.total_chunks === 0);
        const anyKBBuildingInList = kbs.some(kb => kb.total_chunks === 0 && kb.doc_count > 0);
        if (anyProcessing || anyKBBuilding || anyKBBuildingInList) refreshAll();
        return prev;
      });
    }, 3000);
    return () => clearInterval(interval);
  }, [refreshAll]);

  // ─── Upload documents ──────────────────────────────────────────────────────

  const onDrop = useCallback(async (accepted) => {
    if (!accepted.length) return;
    setUploading(true);
    for (const file of accepted) {
      const fd = new FormData();
      fd.append("file", file);
      try {
        await api.post("/documents/upload", fd);
        toast.success(`${file.name} uploaded — extracting…`);
      } catch (err) {
        toast.error(err.response?.data?.detail || `Upload failed: ${file.name}`);
      }
    }
    setUploading(false);
    fetchDocs();
  }, [fetchDocs]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: true,
    accept: {
      "application/pdf": [".pdf"],
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
      "application/msword": [".doc"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
      "application/vnd.ms-excel": [".xls"],
      "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
      "text/csv": [".csv"],
      "text/plain": [".txt", ".md"],
      "image/*": [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tiff"],
    },
  });

  // ─── Document actions ──────────────────────────────────────────────────────

  async function handleDelete(id, name) {
    if (!window.confirm(`Delete "${name}"?`)) return;
    try {
      await api.delete(`/documents/${id}`);
      toast.success("Document deleted");
      setDocs(prev => prev.filter(d => d.id !== id));
      setDocKBMap(prev => { const n = { ...prev }; delete n[id]; return n; });
    } catch {
      toast.error("Delete failed");
    }
  }

  async function handleCreateKB(doc) {
    const defaultName = doc.original_name.replace(/\.[^.]+$/, "") + " KB";
    const name = window.prompt("Knowledge Base name:", defaultName);
    if (!name?.trim()) return;
    setCreatingKB(doc.id);
    try {
      const kb = await createKnowledgeBase(name.trim(), null, [doc.id]);
      toast.success(`Knowledge Base "${name.trim()}" created — building index…`);
      setDocKBMap(prev => ({ ...prev, [doc.id]: { id: kb.id, name: kb.name, total_chunks: 0 } }));
      fetchKBs();
    } catch (e) {
      const status = e.response?.status;
      const detail = e.response?.data?.detail || "";
      if (status === 409) {
        toast.error(detail || "A KB already exists for this document");
        fetchKBStatuses([doc.id]);
      } else {
        toast.error(detail || "Failed to create Knowledge Base");
      }
    } finally {
      setCreatingKB(null);
    }
  }

  async function handleChat(doc) {
    setStartingChat(doc.id);
    try {
      const data = await createChatFromDocument(doc.id);
      navigate(`/chat?chatId=${data.chat_id}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to open chat");
      setStartingChat(null);
    }
  }

  // ─── KB actions ────────────────────────────────────────────────────────────

  async function handleDeleteKB(kb) {
    if (!window.confirm(`Delete Knowledge Base "${kb.name}"? This cannot be undone.`)) return;
    try {
      await deleteKnowledgeBase(kb.id);
      toast.success("Knowledge base deleted");
      setKBs(prev => prev.filter(k => k.id !== kb.id));
      // Clear docKBMap entries that referenced this KB
      setDocKBMap(prev => {
        const next = { ...prev };
        Object.entries(next).forEach(([docId, kbObj]) => {
          if (kbObj?.id === kb.id) next[docId] = null;
        });
        return next;
      });
    } catch {
      toast.error("Failed to delete knowledge base");
    }
  }

  return (
    <div className="flex-1 p-8 overflow-y-auto bg-gray-50 h-full scrollbar-thin">
      <div className="max-w-4xl mx-auto space-y-10">

        {/* Header */}
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Doc AI Workspace</h1>
          <p className="text-gray-500 mt-1">Upload documents, create knowledge bases, and start AI-powered chats</p>
        </div>

        {/* Workflow steps */}
        <div className="flex items-center gap-2 text-xs text-gray-500">
          {["Upload", "Create KB", "Chat"].map((step, i, arr) => (
            <span key={step} className="flex items-center gap-2">
              <span className="px-2.5 py-1 bg-indigo-50 text-indigo-600 rounded-full font-medium">{step}</span>
              {i < arr.length - 1 && <span className="text-gray-300">→</span>}
            </span>
          ))}
        </div>

        {/* ── Documents section ─────────────────────────────────────────────── */}
        <section>
          <h2 className="text-lg font-bold text-gray-800 mb-4">Documents</h2>

          {/* Drop zone */}
          <div
            {...getRootProps()}
            className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-all duration-200 mb-6 ${
              isDragActive
                ? "border-indigo-500 bg-indigo-50 scale-[1.01]"
                : "border-gray-300 bg-white hover:border-indigo-400 hover:bg-indigo-50/40"
            }`}
          >
            <input {...getInputProps()} />
            {uploading ? (
              <div className="flex flex-col items-center gap-3 text-indigo-600">
                <Loader className="w-10 h-10 animate-spin" />
                <p className="font-medium">Uploading…</p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <div className={`p-4 rounded-2xl ${isDragActive ? "bg-indigo-100" : "bg-gray-100"} transition`}>
                  <Upload className={`w-8 h-8 ${isDragActive ? "text-indigo-600" : "text-gray-400"}`} />
                </div>
                <div>
                  <p className="font-semibold text-gray-700">
                    {isDragActive ? "Drop files here" : "Drag & drop files, or click to browse"}
                  </p>
                  <p className="text-gray-400 text-sm mt-1">PDF, Word, Excel, PowerPoint, CSV, TXT, Images</p>
                </div>
              </div>
            )}
          </div>

          {docs.length === 0 ? (
            <div className="text-center py-12 text-gray-400">
              <FilePlus className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <p className="font-medium">No documents yet</p>
              <p className="text-sm">Upload your first document above</p>
            </div>
          ) : (
            <div className="space-y-3">
              {docs.map(doc => (
                <DocCard
                  key={doc.id}
                  doc={doc}
                  docKB={docKBMap[doc.id] ?? null}
                  onDelete={handleDelete}
                  onCreateKB={handleCreateKB}
                  onChat={handleChat}
                  creatingKB={creatingKB}
                  startingChat={startingChat}
                />
              ))}
            </div>
          )}
        </section>

        {/* ── Knowledge Bases section ───────────────────────────────────────── */}
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-gray-800">Knowledge Bases</h2>
            <span className="text-xs text-gray-400">
              {kbs.length} knowledge base{kbs.length !== 1 ? "s" : ""}
            </span>
          </div>

          {kbs.length === 0 ? (
            <div className="text-center py-12 text-gray-400 bg-white rounded-2xl border border-gray-100">
              <Database className="w-10 h-10 mx-auto mb-3 opacity-30" />
              <p className="font-medium">No knowledge bases yet</p>
              <p className="text-sm mt-1">Create one from a ready document above</p>
            </div>
          ) : (
            <div className="space-y-3">
              {kbs.map(kb => (
                <KBCard
                  key={kb.id}
                  kb={kb}
                  allDocs={docs}
                  onDelete={handleDeleteKB}
                  onUpdated={refreshAll}
                />
              ))}
            </div>
          )}
        </section>

      </div>
    </div>
  );
}
