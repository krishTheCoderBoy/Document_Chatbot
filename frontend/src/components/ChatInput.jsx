import { useState, useRef, useCallback, useEffect } from 'react';
import {
  Plus, Upload, Search, Monitor, Database, MessageSquare,
  Mic, MicOff, Send, X, Loader2, Camera,
} from 'lucide-react';
import { useChat } from '../context/ChatContext';
import { transcribeVoice } from '../api/chatApi';
import KnowledgeBaseSelector from './KnowledgeBaseSelector';
import ReferenceChatSelector from './ReferenceChatSelector';
import SearchFilesModal from './SearchFilesModal';
import toast from 'react-hot-toast';

export default function ChatInput({ onSend, disabled, modelId }) {
  const {
    chatId, uploadFiles, uploadScreenshot, selectKnowledgeBase, selectReferenceChat,
    knowledgeBase, referenceChat, screenshotText, setScreenshotText,
    documentsInfo,
  } = useChat();

  const [question, setQuestion] = useState('');
  const [showMenu, setShowMenu] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Modals
  const [showKBSelector, setShowKBSelector] = useState(false);
  const [showRefSelector, setShowRefSelector] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);

  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);

  // Auto-resize textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
  }, [question]);

  const handleSend = () => {
    if (!question.trim() || disabled) return;
    onSend(question.trim(), modelId);
    setQuestion('');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // ─── File Upload ──────────────────────────────────────────────────────────
  const handleFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !chatId) return;
    setUploading(true);
    try {
      const resp = await uploadFiles(files);
      toast.success(`Uploaded ${resp.uploaded?.length || files.length} file(s). Processing in background…`);
    } catch {
      toast.error('File upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  // ─── Screenshot ────────────────────────────────────────────────────────────
  const handleScreenshot = useCallback(async () => {
    setShowMenu(false);
    if (!chatId) { toast.error('Start a chat first'); return; }
    try {
      // Use the Screen Capture API if available, otherwise fall back to a file picker
      let blob;
      if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const track = stream.getVideoTracks()[0];
        const imageCapture = new ImageCapture(track);
        const bitmap = await imageCapture.grabFrame();
        track.stop();
        stream.getTracks().forEach(t => t.stop());
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
      } else {
        // Fallback: let user pick an image file to use as "screenshot"
        toast('Screen capture not supported. Please select an image file.', { icon: '📸', duration: 4000 });
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        blob = await new Promise((res) => {
          input.onchange = (e) => {
            const file = e.target.files[0];
            res(file || null);
          };
          input.click();
        });
        if (!blob) return;
      }
      const toastId = toast.loading('Processing screenshot…');
      const resp = await uploadScreenshot(blob);
      toast.dismiss(toastId);
      if (resp.extracted_text) {
        toast.success('Screenshot captured and OCR complete!');
        setQuestion(prev => prev ? prev + '\n[Screenshot attached]' : '[Screenshot attached]');
      } else {
        toast('Screenshot captured — no text found via OCR.', { icon: '📸' });
      }
    } catch (e) {
      toast.error('Screenshot failed: ' + e.message);
    }
  }, [chatId, uploadScreenshot]);

  // ─── Voice Recording ───────────────────────────────────────────────────────
  const startRecording = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      recorder.ondataavailable = e => { if (e.data.size > 0) audioChunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        setTranscribing(true);
        try {
          const result = await transcribeVoice(blob);
          if (result.text && !result.text.includes('[Voice transcription unavailable')) {
            setQuestion(prev => prev ? prev + ' ' + result.text : result.text);
            toast.success('Voice transcribed!');
          } else {
            toast('Voice recorded but transcription unavailable.', { icon: '🎤' });
          }
        } catch {
          toast.error('Transcription failed');
        } finally {
          setTranscribing(false);
        }
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true);
    } catch {
      toast.error('Microphone access denied');
    }
  }, []);

  const stopRecording = useCallback(() => {
    mediaRecorderRef.current?.stop();
    setRecording(false);
  }, []);

  // ─── Popup Menu Items ──────────────────────────────────────────────────────
  const menuItems = [
    {
      icon: Upload, label: 'Upload Files', color: 'text-blue-600',
      action: () => { setShowMenu(false); fileInputRef.current?.click(); },
    },
    {
      icon: Search, label: 'Search Uploaded Files', color: 'text-teal-600',
      action: () => { setShowMenu(false); if (!chatId) { toast.error('Start a chat first'); return; } setShowSearchModal(true); },
    },
    {
      icon: Camera, label: 'Capture Screen', color: 'text-orange-600',
      action: handleScreenshot,
    },
    {
      icon: Database, label: 'Add Knowledge Base', color: 'text-indigo-600',
      action: () => { setShowMenu(false); if (!chatId) { toast.error('Start a chat first'); return; } setShowKBSelector(true); },
    },
    {
      icon: MessageSquare, label: 'Reference Chat', color: 'text-violet-600',
      action: () => { setShowMenu(false); if (!chatId) { toast.error('Start a chat first'); return; } setShowRefSelector(true); },
    },
  ];

  const canSend = question.trim().length > 0 && !disabled;

  return (
    <>
      {/* Active context pills */}
      {(knowledgeBase || referenceChat || screenshotText || documentsInfo.length > 0) && (
        <div className="px-4 py-2 flex flex-wrap gap-2">
          {documentsInfo.slice(0, 3).map(d => (
            <span key={d.id} className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-xs text-blue-700">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 flex-shrink-0" />
              {d.name}
              {d.status === 'processing' && <Loader2 size={10} className="animate-spin" />}
            </span>
          ))}
          {documentsInfo.length > 3 && (
            <span className="px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-xs text-blue-700">
              +{documentsInfo.length - 3} more
            </span>
          )}
          {knowledgeBase && (
            <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-xs text-indigo-700">
              <Database size={10} />
              {knowledgeBase.name}
            </span>
          )}
          {referenceChat && (
            <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-50 border border-violet-200 text-xs text-violet-700">
              <MessageSquare size={10} />
              Ref: {referenceChat.title}
            </span>
          )}
          {screenshotText && (
            <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200 text-xs text-orange-700">
              <Camera size={10} />
              Screenshot attached
              <button onClick={() => setScreenshotText(null)} className="ml-0.5 hover:text-orange-900">
                <X size={10} />
              </button>
            </span>
          )}
        </div>
      )}

      {/* Input row */}
      <div className="relative px-4 pb-4">
        <div className="flex items-end gap-2 bg-white border border-gray-200 rounded-2xl shadow-sm px-3 py-2">
          {/* Plus button */}
          <div className="relative flex-shrink-0">
            <button
              onClick={() => setShowMenu(v => !v)}
              className="w-9 h-9 rounded-xl bg-gray-100 hover:bg-gray-200 flex items-center justify-center transition-colors text-gray-600"
              title="Attach / options"
            >
              <Plus size={18} />
            </button>

            {/* Dropdown menu */}
            {showMenu && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowMenu(false)} />
                <div className="absolute bottom-12 left-0 z-20 bg-white rounded-2xl shadow-xl border border-gray-100 overflow-hidden w-56 py-1">
                  {menuItems.map(item => (
                    <button
                      key={item.label}
                      onClick={item.action}
                      className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 transition-colors text-left"
                    >
                      <item.icon size={16} className={item.color} />
                      <span className="text-sm text-gray-700">{item.label}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Textarea */}
          <textarea
            ref={textareaRef}
            value={question}
            onChange={e => setQuestion(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={chatId ? 'Ask a question…' : 'Click New Chat to start…'}
            disabled={disabled || !chatId}
            rows={1}
            className="flex-1 resize-none bg-transparent text-sm text-gray-800 placeholder-gray-400 focus:outline-none py-1.5 max-h-40 disabled:cursor-not-allowed"
          />

          {/* Voice / Send */}
          <div className="flex items-center gap-1 flex-shrink-0">
            {transcribing ? (
              <div className="w-9 h-9 flex items-center justify-center">
                <Loader2 size={18} className="animate-spin text-indigo-500" />
              </div>
            ) : recording ? (
              <button
                onClick={stopRecording}
                className="w-9 h-9 rounded-xl bg-red-100 hover:bg-red-200 flex items-center justify-center transition-all animate-pulse"
                title="Stop recording"
              >
                <MicOff size={16} className="text-red-600" />
              </button>
            ) : (
              <button
                onClick={startRecording}
                disabled={disabled}
                className="w-9 h-9 rounded-xl hover:bg-gray-100 flex items-center justify-center transition-colors text-gray-500 disabled:opacity-50"
                title="Voice input"
              >
                <Mic size={16} />
              </button>
            )}

            <button
              onClick={handleSend}
              disabled={!canSend}
              className="w-9 h-9 rounded-xl bg-indigo-600 hover:bg-indigo-700 flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              title="Send message"
            >
              {uploading ? (
                <Loader2 size={15} className="animate-spin text-white" />
              ) : (
                <Send size={15} className="text-white" />
              )}
            </button>
          </div>
        </div>

        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.txt,.pptx,.png,.jpg,.jpeg"
          className="hidden"
          onChange={handleFileChange}
        />
      </div>

      {/* Modals */}
      {showKBSelector && (
        <KnowledgeBaseSelector
          currentKbId={knowledgeBase?.id}
          onSelect={async (kb) => { await selectKnowledgeBase(kb); toast.success(`Knowledge base "${kb.name}" selected`); }}
          onClose={() => setShowKBSelector(false)}
        />
      )}
      {showRefSelector && (
        <ReferenceChatSelector
          activeChatId={chatId}
          currentChatId={referenceChat?.id}
          onSelect={async (chat) => { await selectReferenceChat(chat); toast.success(`Referencing "${chat.title}"`); }}
          onClose={() => setShowRefSelector(false)}
        />
      )}
      {showSearchModal && chatId && (
        <SearchFilesModal
          chatId={chatId}
          onClose={() => setShowSearchModal(false)}
        />
      )}
    </>
  );
}
