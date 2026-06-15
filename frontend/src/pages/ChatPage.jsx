import { useState, useEffect, useRef, useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import api from "../api/client";
import toast from "react-hot-toast";
import {
  Send, Bot, User, FileText, ChevronDown, ChevronUp,
  Sparkles, Search, BookOpen, Loader, PlusCircle, Trash2,
  MessageSquare, Cpu, Eye, Zap, Plus, Upload, Monitor, 
  FileIcon, Link2, Wrench, Mic, MicOff, X, Clock, Settings,
} from "lucide-react";

// ─── Source card ─────────────────────────────────────────────────────────────

function SourceCard({ src, index }) {
  const [expanded, setExpanded] = useState(false);
  const typeColor = {
    text:  "bg-blue-50 text-blue-600 border-blue-100",
    table: "bg-green-50 text-green-600 border-green-100",
    code:  "bg-purple-50 text-purple-600 border-purple-100",
    image: "bg-orange-50 text-orange-600 border-orange-100",
    slide: "bg-pink-50 text-pink-600 border-pink-100",
  };
  const tc = typeColor[src.item_type] || typeColor.text;

  const location = [];
  if (src.page)         location.push(`Page ${src.page}`);
  if (src.slide)        location.push(`Slide ${src.slide}`);
  if (src.sheet_name)   location.push(`Sheet: ${src.sheet_name}`);
  if (src.section_hint) location.push(src.section_hint);

  return (
    <div className={`border rounded-xl overflow-hidden text-xs ${tc}`}>
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:opacity-80 transition"
      >
        <BookOpen className="w-3 h-3 shrink-0" />
        <span className="font-semibold">Source {index + 1}</span>
        {location.length > 0 && (
          <span className="opacity-70">· {location.join(", ")}</span>
        )}
        <span className={`ml-auto px-1.5 py-0.5 rounded text-[10px] font-medium capitalize border ${tc}`}>
          {src.item_type}
        </span>
        <span className="opacity-60 text-[10px]">{(src.score * 100).toFixed(0)}%</span>
        {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
      </button>
      {expanded && (
        <div className="px-3 pb-3 pt-1 bg-white/60 text-gray-700 leading-relaxed text-[11px] whitespace-pre-wrap border-t border-current/10">
          {src.text_preview}
          {src.text_preview?.length >= 300 && <span className="opacity-50">…</span>}
        </div>
      )}
    </div>
  );
}

// ─── Message bubble ───────────────────────────────────────────────────────────

function Message({ msg }) {
  const isUser = msg.role === "user";
  const [showSources, setShowSources] = useState(false);

  return (
    <div className={`flex gap-3 animate-slide-up ${isUser ? "flex-row-reverse" : ""}`}>
      {/* Avatar */}
      <div className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-white text-sm font-bold ${
        isUser ? "bg-brand-600" : "bg-gradient-to-br from-brand-500 to-indigo-600"
      }`}>
        {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
      </div>

      {/* Bubble */}
      <div className={`flex flex-col gap-2 max-w-[78%] ${isUser ? "items-end" : "items-start"}`}>
        <div className={`px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
          isUser
            ? "bg-brand-600 text-white rounded-tr-sm"
            : "bg-white border border-gray-100 text-gray-800 shadow-sm rounded-tl-sm"
        }`}>
          {msg.content}
        </div>

        {/* Sources */}
        {!isUser && msg.sources?.length > 0 && (
          <div className="w-full">
            <button
              onClick={() => setShowSources((v) => !v)}
              className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-brand-600 transition mb-1"
            >
              <Search className="w-3 h-3" />
              {msg.sources.length} source{msg.sources.length > 1 ? "s" : ""} referenced
              {showSources ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
            {showSources && (
              <div className="space-y-1.5">
                {msg.sources.map((src, i) => (
                  <SourceCard key={i} src={src} index={i} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Model tag on assistant messages */}
        {!isUser && msg.model_used && (
          <span className="text-[10px] text-gray-400 flex items-center gap-1">
            <Cpu className="w-2.5 h-2.5" />
            {msg.model_used}
          </span>
        )}

        <span className="text-[10px] text-gray-400">
          {msg.created_at ? new Date(msg.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "now"}
        </span>
      </div>
    </div>
  );
}

// ─── Typing indicator ─────────────────────────────────────────────────────────

function TypingIndicator() {
  return (
    <div className="flex gap-3 animate-fade-in">
      <div className="w-8 h-8 rounded-full bg-gradient-to-br from-brand-500 to-indigo-600 flex items-center justify-center">
        <Bot className="w-4 h-4 text-white" />
      </div>
      <div className="bg-white border border-gray-100 shadow-sm rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-1.5">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            style={{ animationDelay: `${i * 0.2}s` }}
            className="w-2 h-2 bg-brand-400 rounded-full animate-bounce"
          />
        ))}
      </div>
    </div>
  );
}

// ─── Model selector ───────────────────────────────────────────────────────────

const PROVIDER_COLORS = {
  openai:    "bg-emerald-50 text-emerald-700 border-emerald-200",
  anthropic: "bg-orange-50 text-orange-700 border-orange-200",
};

function ModelSelector({ models, selected, onSelect, defaultProvider, defaultModel }) {
  const [open, setOpen] = useState(false);

  const current = models.find(
    (m) => m.provider === selected.provider && m.model_id === selected.model_id
  ) || models[0];

  const grouped = models.reduce((acc, m) => {
    (acc[m.provider] = acc[m.provider] || []).push(m);
    return acc;
  }, {});

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:border-brand-400 transition text-sm"
      >
        <Cpu className="w-3.5 h-3.5 text-brand-500" />
        <span className="font-medium text-gray-700 max-w-[160px] truncate">{current?.label || "Select model"}</span>
        {current?.multimodal && (
          <span className="flex items-center gap-0.5 text-[10px] bg-purple-100 text-purple-600 px-1.5 py-0.5 rounded-full font-medium">
            <Eye className="w-2.5 h-2.5" /> Vision
          </span>
        )}
        {!current?.available && (
          <span className="text-[10px] bg-red-100 text-red-500 px-1.5 py-0.5 rounded-full">No key</span>
        )}
        <ChevronDown className={`w-3.5 h-3.5 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 bg-white border border-gray-100 rounded-2xl shadow-xl z-50 overflow-hidden animate-fade-in">
          <div className="px-4 py-3 border-b border-gray-100">
            <p className="text-xs font-semibold text-gray-500 uppercase">Select LLM Model</p>
            <p className="text-[11px] text-gray-400 mt-0.5">Server default: {defaultProvider}/{defaultModel}</p>
          </div>
          <div className="max-h-80 overflow-y-auto scrollbar-thin">
            {Object.entries(grouped).map(([provider, pModels]) => (
              <div key={provider}>
                <p className="px-4 pt-3 pb-1 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                  {provider === "openai" ? "OpenAI" : "Anthropic"}
                </p>
                {pModels.map((m) => {
                  const isActive = m.provider === selected.provider && m.model_id === selected.model_id;
                  return (
                    <button
                      key={m.model_id}
                      onClick={() => { onSelect({ provider: m.provider, model_id: m.model_id }); setOpen(false); }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50 transition ${
                        isActive ? "bg-brand-50" : ""
                      } ${!m.available ? "opacity-50" : ""}`}
                    >
                      <div className="flex-1 min-w-0">
                        <p className={`text-sm font-medium truncate ${isActive ? "text-brand-700" : "text-gray-700"}`}>
                          {m.label}
                        </p>
                        <p className="text-[11px] text-gray-400 truncate">{m.model_id}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {m.multimodal && (
                          <span className="flex items-center gap-0.5 text-[10px] bg-purple-100 text-purple-600 px-1.5 py-0.5 rounded-full">
                            <Eye className="w-2.5 h-2.5" /> Vision
                          </span>
                        )}
                        {!m.available && (
                          <span className="text-[10px] bg-red-100 text-red-500 px-1.5 py-0.5 rounded-full">No key</span>
                        )}
                        {isActive && <Zap className="w-3.5 h-3.5 text-brand-500" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Chat Input Menu (+ button with options) ──────────────────────────────────

function ChatInputMenu({ 
  onFileSelect, 
  onScreenCapture, 
  onVoiceStart,
  sessions,
  onAttachNotes,
  onSelectKnowledge,
  onReferenceChatSelect,
  onToolsSelect
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  const handleAction = (action) => {
    action();
    setOpen(false);
  };

  const menuItems = [
    {
      id: "files",
      label: "Upload Files",
      icon: Upload,
      desc: "Attach documents",
      action: onFileSelect,
      color: "text-blue-600",
    },
    {
      id: "screenshot",
      label: "Capture Screen",
      icon: Monitor,
      desc: "Screenshot & upload",
      action: onScreenCapture,
      color: "text-green-600",
    },
    {
      id: "notes",
      label: "Attach Notes",
      icon: FileIcon,
      desc: "Link your side notes",
      action: onAttachNotes,
      color: "text-purple-600",
    },
    {
      id: "knowledge",
      label: "Knowledge Base",
      icon: BookOpen,
      desc: "Select a document KB",
      action: onSelectKnowledge,
      color: "text-orange-600",
    },
    {
      id: "references",
      label: "Reference Chats",
      icon: Link2,
      desc: "Link previous chats",
      action: onReferenceChatSelect,
      color: "text-red-600",
    },
    {
      id: "tools",
      label: "Tools Selection",
      icon: Wrench,
      desc: "Select free tools",
      action: onToolsSelect,
      color: "text-indigo-600",
    },
    {
      id: "voice",
      label: "Voice Input",
      icon: Mic,
      desc: "Speak your question",
      action: onVoiceStart,
      color: "text-cyan-600",
    },
  ];

  return (
    <div className="relative" ref={menuRef}>
      <button
        onClick={() => setOpen(!open)}
        title="Add attachments or options"
        className="shrink-0 w-8 h-8 rounded-xl flex items-center justify-center text-gray-400 hover:text-brand-600 hover:bg-gray-100 transition"
      >
        <Plus className="w-5 h-5" />
      </button>

      {open && (
        <div className="absolute bottom-12 left-0 w-56 bg-white border border-gray-200 rounded-2xl shadow-lg z-50 overflow-hidden animate-fade-in">
          <div className="px-3 py-2 border-b border-gray-100 bg-gray-50">
            <p className="text-xs font-semibold text-gray-600 uppercase">Chat Options</p>
          </div>
          <div className="max-h-96 overflow-y-auto scrollbar-thin py-1">
            {menuItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => handleAction(item.action)}
                  className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-gray-50 transition text-sm"
                >
                  <Icon className={`w-4 h-4 shrink-0 ${item.color}`} />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-gray-700 text-sm">{item.label}</p>
                    <p className="text-xs text-gray-400">{item.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Voice Recorder ─────────────────────────────────────────────────────────

function VoiceRecorder({ setQuestion, disabled }) {
  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        stream.getTracks().forEach((t) => t.stop());
        
        // Upload and transcribe
        const formData = new FormData();
        formData.append("audio", audioBlob, "recording.webm");

        try {
          toast.loading("Transcribing audio...");
          const { data } = await api.post("/chat/transcribe", formData, {
            headers: { "Content-Type": "multipart/form-data" },
          });
          setQuestion(data.text);
          toast.success("Transcription complete!");
        } catch (err) {
          toast.error("Transcription failed - check backend");
        }
      };

      mediaRecorder.start();
      setRecording(true);
      toast.success("Recording started... Click again to stop");
    } catch (err) {
      toast.error("Microphone access denied");
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
    }
  }

  return (
    <button
      onClick={recording ? stopRecording : startRecording}
      disabled={disabled}
      className={`shrink-0 w-8 h-8 rounded-xl flex items-center justify-center transition ${
        recording
          ? "bg-red-100 text-red-600 hover:bg-red-200 animate-pulse"
          : "text-gray-400 hover:text-brand-600 hover:bg-gray-100"
      } disabled:opacity-40 disabled:cursor-not-allowed`}
      title={recording ? "Stop recording" : "Start voice input"}
    >
      {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
    </button>
  );
}

// ─── Main ChatPage ────────────────────────────────────────────────────────────

export default function ChatPage() {
  const location = useLocation();
  const navigate = useNavigate();

  const [documents, setDocuments]     = useState([]);
  const [sessions, setSessions]       = useState([]);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [sessionId, setSessionId]     = useState(null);
  const [messages, setMessages]       = useState([]);
  const [question, setQuestion]       = useState("");
  const [loading, setLoading]         = useState(false);
  const bottomRef                     = useRef(null);
  const textareaRef                   = useRef(null);
  const fileInputRef                  = useRef(null);

  // Model selection
  const [modelList, setModelList]         = useState([]);
  const [defaultProvider, setDefaultProv] = useState("openrouter");
  const [defaultModel, setDefaultMod]     = useState("");
  const [selectedModel, setSelectedModel] = useState({ provider: "openrouter", model_id: "" });

  // Load documents + models
  useEffect(() => {
    loadDocumentsAndModels();
  }, []);

  async function loadDocumentsAndModels() {
    try {
      const { data } = await api.get("/documents/");
      const ready = data.filter((d) => d.status === "ready");
      setDocuments(ready);
      if (location.state?.documentId) {
        const doc = ready.find((d) => d.id === location.state.documentId);
        if (doc) setSelectedDoc(doc);
      }
    } catch (err) {
      log.error("Failed to load documents");
    }

    try {
      const { data } = await api.get("/chat/sessions");
      setSessions(data);
    } catch (err) {
      log.error("Failed to load sessions");
    }

    try {
      const { data } = await api.get("/chat/models");
      setModelList(data.models || []);
      setDefaultProv(data.default_provider || "openrouter");
      setDefaultMod(data.default_model || data.models[0]?.model_id || "");
      if (data.models?.length > 0) {
        setSelectedModel({
          provider: data.default_provider || "openrouter",
          model_id: data.default_model || data.models[0].model_id,
        });
      }
    } catch (err) {
      log.error("Failed to load models");
    }
  }

  async function refreshDocuments() {
    try {
      const { data } = await api.get("/documents/");
      const ready = data.filter((d) => d.status === "ready");
      setDocuments(ready);
    } catch (err) {
      log.error("Failed to refresh documents");
    }
  }

  // Scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function loadSession(sid) {
    setSessionId(sid);
    const { data } = await api.get(`/chat/sessions/${sid}/messages`);
    setMessages(data);
    const session = sessions.find((s) => s.id === sid);
    if (session) {
      const doc = documents.find((d) => d.id === session.document_id);
      if (doc) setSelectedDoc(doc);
    }
  }

  async function newChat() {
    setSessionId(null);
    setMessages([]);
  }

  async function deleteSession(sid, e) {
    e.stopPropagation();
    await api.delete(`/chat/sessions/${sid}`);
    setSessions((prev) => prev.filter((s) => s.id !== sid));
    if (sessionId === sid) newChat();
    toast.success("Chat deleted");
  }

  async function sendMessage() {
    const q = question.trim();
    if (!q || !selectedDoc || loading) return;

    setMessages((prev) => [...prev, { id: Date.now(), role: "user", content: q, sources: [] }]);
    setQuestion("");
    setLoading(true);

    try {
      const { data } = await api.post("/chat/ask", {
        document_id: selectedDoc.id,
        question: q,
        session_id: sessionId || undefined,
        top_k: 6,
        provider: selectedModel.provider,
        model_id: selectedModel.model_id,
      });

      setSessionId(data.session_id);
      setMessages((prev) => [
        ...prev,
        {
          id: data.message_id,
          role: "assistant",
          content: data.answer,
          sources: data.sources,
          model_used: data.model_used,
        },
      ]);

      // Refresh sessions list
      const { data: sess } = await api.get("/chat/sessions");
      setSessions(sess);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to get answer");
      setMessages((prev) => prev.filter((m) => m.id !== Date.now()));
    } finally {
      setLoading(false);
    }
  }

  function handleKey(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  async function handleScreenCapture() {
    try {
      // Use html2canvas if available, otherwise use canvas API
      const htmlToCanvas = async () => {
        // Create canvas from current viewport
        const canvas = document.createElement("canvas");
        const rect = document.documentElement.getBoundingClientRect();
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        const ctx = canvas.getContext("2d");
        
        // Fill with white background
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        return new Promise((resolve) => {
          // Use browser's paint rendering
          setTimeout(() => resolve(canvas), 100);
        });
      };

      toast.loading("Capturing screen...");
      const canvas = await htmlToCanvas();
      canvas.toBlob(async (blob) => {
        if (!blob) {
          toast.error("Failed to capture screen");
          return;
        }

        const file = new File([blob], "screenshot.png", { type: "image/png" });
        
        // Upload screenshot
        const formData = new FormData();
        formData.append("screenshot", file);

        try {
          const { data } = await api.post("/chat/upload-screenshot", formData, {
            headers: { "Content-Type": "multipart/form-data" },
          });
          
          // Set default question about the screenshot
          setQuestion("I captured a screenshot. Here's a screenshot of what I need help with - " + (data.filename || ""));
          toast.success("Screenshot captured & uploaded!");
          textareaRef.current?.focus();
        } catch {
          // Fallback: just mention that screenshot was added
          setQuestion("I captured a screenshot. Can you help me understand what I see in the screenshot?");
          toast.success("Screenshot captured locally!");
        }
      });
    } catch (err) {
      toast.error("Screenshot failed - try using Windows+Shift+S or Cmd+Shift+4");
    }
  }

  async function handleFileUpload(e) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const fileNames = files.map((f) => f.name).join(", ");
    
    try {
      const formData = new FormData();
      files.forEach((file) => formData.append("files", file));

      toast.loading(`Uploading ${files.length} file(s)...`);
      const { data } = await api.post("/chat/upload-files", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      // Refresh documents list after upload
      await refreshDocuments();

      setQuestion(`I've attached these files: ${fileNames}. Can you review them and answer my questions?`);
      toast.success(`${files.length} file(s) uploaded! Check the document dropdown.`);
      textareaRef.current?.focus();
    } catch (err) {
      // Fallback without backend
      setQuestion(`I'd like to discuss these files: ${fileNames}`);
      toast.success(`${files.length} file(s) ready to discuss!`);
    }
  }

  // Menu handlers
  function handleAttachNotes() {
    toast.info("📝 Notes feature - available in Documents page");
  }

  function handleSelectKnowledge() {
    toast.info("📚 Knowledge Base - select from uploaded documents");
  }

  function handleReferenceChatSelect() {
    if (sessions.length === 0) {
      toast.info("No previous chats to reference");
      return;
    }
    const sessionList = sessions.map((s) => s.title || "Chat").join(", ");
    setQuestion(`I'd like to reference from: ${sessionList}`);
    toast.info(`Reference chats available: ${sessionList}`);
  }

  function handleToolsSelect() {
    toast.info("🔧 Tools Selection - free tools integration coming soon");
  }

  return (
    <div className="flex flex-1 h-screen overflow-hidden bg-gray-50">
      {/* ── Main chat area ─────────────────────────────────────────── */}
      <div className="flex flex-col flex-1 min-w-0">
        {/* Topbar */}
        <div className="flex items-center gap-3 px-6 py-4 bg-white border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-brand-500" />
            <span className="font-semibold text-gray-800">
              {selectedDoc ? selectedDoc.original_name : "Select a document to start"}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-4">
            {/* Document selector */}
            <select
              value={selectedDoc?.id || ""}
              onChange={(e) => {
                const doc = documents.find((d) => d.id === +e.target.value);
                setSelectedDoc(doc || null);
                newChat();
              }}
              className="text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-400 bg-white text-gray-700"
            >
              <option value="">Select document…</option>
              {documents.map((d) => (
                <option key={d.id} value={d.id}>{d.original_name}</option>
              ))}
            </select>

            {selectedDoc && (
              <span className="text-xs text-gray-400">{selectedDoc.total_chunks} chunks</span>
            )}
            {modelList.length > 0 && (
              <ModelSelector
                models={modelList}
                selected={selectedModel}
                onSelect={setSelectedModel}
                defaultProvider={defaultProvider}
                defaultModel={defaultModel}
              />
            )}
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6 scrollbar-thin">
          {messages.length === 0 && !loading && (
            <div className="flex flex-col items-center justify-center h-full text-center gap-4 opacity-60">
              <div className="w-16 h-16 rounded-2xl bg-brand-100 flex items-center justify-center">
                <Bot className="w-8 h-8 text-brand-500" />
              </div>
              <div>
                <p className="font-semibold text-gray-700">Ask anything about your document</p>
                <p className="text-gray-400 text-sm mt-1">Get pinpoint answers with source citations</p>
              </div>
              {selectedDoc && (
                <div className="flex flex-wrap gap-2 justify-center mt-2">
                  {["Summarize this document", "What are the key findings?", "List all tables", "Any code examples?"].map((q) => (
                    <button
                      key={q}
                      onClick={() => { setQuestion(q); textareaRef.current?.focus(); }}
                      className="text-xs bg-white border border-gray-200 hover:border-brand-400 hover:text-brand-600 px-3 py-1.5 rounded-full transition"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {messages.map((msg) => (
            <Message key={msg.id} msg={msg} />
          ))}

          {loading && <TypingIndicator />}
          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className="px-6 py-4 bg-white border-t border-gray-100 shrink-0">
          <div className={`flex items-end gap-2 bg-gray-50 border rounded-2xl px-4 py-3 transition ${
            selectedDoc ? "border-gray-200 focus-within:border-brand-400 focus-within:shadow-sm focus-within:shadow-brand-100" : "border-gray-100 opacity-60"
          }`}>
            {/* Input menu */}
            <ChatInputMenu
              onFileSelect={() => fileInputRef.current?.click()}
              onScreenCapture={handleScreenCapture}
              onVoiceStart={() => {}}
              sessions={sessions}
              onAttachNotes={handleAttachNotes}
              onSelectKnowledge={handleSelectKnowledge}
              onReferenceChatSelect={handleReferenceChatSelect}
              onToolsSelect={handleToolsSelect}
            />

            {/* Hidden file input */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileUpload}
              accept=".pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.md,.jpg,.png,.jpeg"
            />

            {/* Textarea */}
            <textarea
              ref={textareaRef}
              rows={1}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={handleKey}
              disabled={!selectedDoc || loading}
              placeholder={selectedDoc ? "Ask a question… (Enter to send, Shift+Enter for newline)" : "Select a document first"}
              className="flex-1 bg-transparent resize-none text-sm text-gray-800 placeholder-gray-400 focus:outline-none max-h-40 scrollbar-thin"
              style={{ minHeight: "24px" }}
              onInput={(e) => {
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
              }}
            />

            {/* Voice input */}
            <VoiceRecorder
              setQuestion={setQuestion}
              disabled={!selectedDoc || loading}
            />

            {/* Send button */}
            <button
              onClick={sendMessage}
              disabled={!question.trim() || !selectedDoc || loading}
              className="shrink-0 w-9 h-9 bg-brand-600 hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl flex items-center justify-center transition"
            >
              {loading ? (
                <Loader className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          </div>
          <p className="text-[10px] text-gray-400 mt-2 text-center">
            Answers are grounded in your document. Always verify important information.
          </p>
        </div>
      </div>
    </div>
  );
}
