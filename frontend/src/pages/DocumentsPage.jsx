import { useState, useEffect, useCallback } from "react";
import { useDropzone } from "react-dropzone";
import { useNavigate } from "react-router-dom";
import api from "../api/client";
import toast from "react-hot-toast";
import {
  Upload, FileText, FileSpreadsheet, Presentation, Image,
  Trash2, MessageSquare, Clock, CheckCircle, XCircle, Loader,
  FilePlus, Database, Sparkles,
} from "lucide-react";
import { createKnowledgeBase } from "../api/knowledgeBaseApi";
import { useChat } from "../context/ChatContext";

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
    processing: { cls: "bg-yellow-100 text-yellow-700", icon: <Loader className="w-3 h-3 animate-spin" />, label: "Processing" },
    ready:      { cls: "bg-green-100 text-green-700",  icon: <CheckCircle className="w-3 h-3" />,          label: "Ready" },
    error:      { cls: "bg-red-100 text-red-600",      icon: <XCircle className="w-3 h-3" />,              label: "Error" },
  };
  const s = map[status] || map.processing;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${s.cls}`}>
      {s.icon} {s.label}
    </span>
  );
}

export default function DocumentsPage() {
  const [docs, setDocs]       = useState([]);
  const [uploading, setUploading] = useState(false);
  const [creatingKB, setCreatingKB] = useState(null); // doc id being promoted to KB
  const navigate              = useNavigate();
  const { startNewChat, uploadFiles } = useChat();

  async function fetchDocs() {
    try {
      const { data } = await api.get("/documents/");
      setDocs(data);
    } catch {
      toast.error("Failed to load documents");
    }
  }

  useEffect(() => {
    fetchDocs();
    const interval = setInterval(() => {
      // Auto-refresh while any doc is still processing
      setDocs((prev) => {
        if (prev.some((d) => d.status === "processing")) {
          fetchDocs();
        }
        return prev;
      });
    }, 3000);
    return () => clearInterval(interval);
  }, []);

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
  }, []);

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

  async function deleteDoc(id, name) {
    if (!window.confirm(`Delete "${name}"?`)) return;
    try {
      await api.delete(`/documents/${id}`);
      toast.success("Document deleted");
      setDocs((prev) => prev.filter((d) => d.id !== id));
    } catch {
      toast.error("Delete failed");
    }
  }

  async function handleOpenWorkspace(doc) {
    try {
      const chatId = await startNewChat();
      // Navigate to workspace — uploadFiles will attach this doc after redirect
      navigate("/workspace", { state: { preloadDocId: doc.id, preloadDocName: doc.original_name } });
    } catch {
      toast.error("Failed to open workspace");
    }
  }

  async function handleCreateKB(doc) {
    const name = window.prompt("Knowledge Base name:", doc.original_name.replace(/\.[^.]+$/, ""));
    if (!name) return;
    setCreatingKB(doc.id);
    try {
      await createKnowledgeBase(name, null, [doc.id]);
      toast.success(`Knowledge base "${name}" created!`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to create KB");
    } finally {
      setCreatingKB(null);
    }
  }

  return (
    <div className="flex-1 p-8 overflow-y-auto bg-gray-50 h-full scrollbar-thin">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Documents</h1>
          <p className="text-gray-500 mt-1">Upload documents to extract and chat with them</p>
        </div>

        {/* Drop zone */}
        <div
          {...getRootProps()}
          className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-all duration-200 mb-8 ${
            isDragActive
              ? "border-brand-500 bg-brand-50 scale-[1.01]"
              : "border-gray-300 bg-white hover:border-brand-400 hover:bg-brand-50/40"
          }`}
        >
          <input {...getInputProps()} />
          {uploading ? (
            <div className="flex flex-col items-center gap-3 text-brand-600">
              <Loader className="w-10 h-10 animate-spin" />
              <p className="font-medium">Uploading…</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3">
              <div className={`p-4 rounded-2xl ${isDragActive ? "bg-brand-100" : "bg-gray-100"} transition`}>
                <Upload className={`w-8 h-8 ${isDragActive ? "text-brand-600" : "text-gray-400"}`} />
              </div>
              <div>
                <p className="font-semibold text-gray-700">
                  {isDragActive ? "Drop your files here" : "Drag & drop files, or click to browse"}
                </p>
                <p className="text-gray-400 text-sm mt-1">
                  PDF, Word, Excel, PowerPoint, CSV, TXT, Images — any document
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Document list */}
        {docs.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <FilePlus className="w-12 h-12 mx-auto mb-3 opacity-40" />
            <p className="text-lg">No documents yet</p>
            <p className="text-sm">Upload your first document above</p>
          </div>
        ) : (
          <div className="grid gap-4">
            {docs.map((doc) => (
              <div
                key={doc.id}
                className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 flex items-center gap-4 hover:shadow-md transition-shadow duration-200 animate-fade-in"
              >
                <div className="p-3 bg-gray-50 rounded-xl">{getIcon(doc.original_name)}</div>

                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-gray-800 truncate">{doc.original_name}</p>
                  <div className="flex items-center gap-3 mt-1">
                    <StatusBadge status={doc.status} />
                    {doc.file_format && (
                      <span className="text-xs text-gray-400 uppercase">{doc.file_format.replace(".", "")}</span>
                    )}
                    {doc.total_chunks > 0 && (
                      <span className="text-xs text-gray-400">{doc.total_chunks} chunks indexed</span>
                    )}
                    <span className="text-xs text-gray-300 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(doc.created_at).toLocaleDateString()}
                    </span>
                  </div>
                  {doc.error_msg && (
                    <p className="text-xs text-red-500 mt-1 truncate">{doc.error_msg}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {doc.status === "ready" && (
                    <>
                      <button
                        onClick={() => handleOpenWorkspace(doc)}
                        className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium px-3 py-2 rounded-xl transition"
                        title="Open in Workspace"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Workspace
                      </button>
                      <button
                        onClick={() => navigate("/chat", { state: { documentId: doc.id, documentName: doc.original_name } })}
                        className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium px-3 py-2 rounded-xl transition"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Chat
                      </button>
                      <button
                        onClick={() => handleCreateKB(doc)}
                        disabled={creatingKB === doc.id}
                        className="flex items-center gap-1.5 border border-indigo-300 text-indigo-700 hover:bg-indigo-50 text-sm font-medium px-3 py-2 rounded-xl transition disabled:opacity-50"
                        title="Create Knowledge Base"
                      >
                        {creatingKB === doc.id ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                        KB
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => deleteDoc(doc.id, doc.original_name)}
                    className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
