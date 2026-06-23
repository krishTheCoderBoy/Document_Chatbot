import { createContext, useContext, useState, useCallback, useRef } from 'react';
import * as chatApi from '../api/chatApi';
import toast from 'react-hot-toast';

const ChatContext = createContext(null);

export function ChatProvider({ children }) {
  // Current active chat session
  const [chatId, setChatId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [documentIds, setDocumentIds] = useState([]);
  const [documentsInfo, setDocumentsInfo] = useState([]); // [{id, name, status}]
  const [knowledgeBase, setKnowledgeBase] = useState(null); // {id, name}
  const [referenceChat, setReferenceChat] = useState(null); // {id, title}
  const [screenshotText, setScreenshotText] = useState(null); // transient per-message
  const [isLoading, setIsLoading] = useState(false);
  const [contextType, setContextType] = useState(null); // last used context type

  // ─── New Chat ──────────────────────────────────────────────────────────────

  const startNewChat = useCallback(async () => {
    try {
      const data = await chatApi.createChat();
      setChatId(data.chat_id);
      setMessages([]);
      setDocumentIds([]);
      setDocumentsInfo([]);
      setKnowledgeBase(null);
      setReferenceChat(null);
      setScreenshotText(null);
      setContextType(null);
      return data.chat_id;
    } catch (e) {
      toast.error('Failed to create new chat');
      throw e;
    }
  }, []);

  // ─── Restore existing chat ─────────────────────────────────────────────────

  const loadChat = useCallback(async (id) => {
    try {
      setIsLoading(true);
      const data = await chatApi.getChat(id);
      setChatId(data.id);
      setMessages(data.messages || []);
      setDocumentIds(data.document_ids || []);
      setDocumentsInfo(data.documents || []);
      setKnowledgeBase(data.knowledge_base || null);
      setReferenceChat(data.reference_chat || null);
      setScreenshotText(null);
      return data;
    } catch (e) {
      toast.error('Failed to load chat');
      throw e;
    } finally {
      setIsLoading(false);
    }
  }, []);

  // ─── Send message ──────────────────────────────────────────────────────────

  const sendMessage = useCallback(async (question, modelId = null) => {
    if (!chatId) throw new Error('No active chat');

    // Optimistic user message
    const tempId = `temp_${Date.now()}`;
    setMessages(prev => [...prev, {
      id: tempId,
      role: 'user',
      content: question,
      created_at: new Date().toISOString(),
    }]);
    setIsLoading(true);

    try {
      const resp = await chatApi.sendMessage(chatId, question, {
        modelId,
        screenshotText,
        topK: 6,
      });

      // Replace temp user msg + add assistant msg
      setMessages(prev => {
        const without = prev.filter(m => m.id !== tempId);
        return [
          ...without,
          { id: `u_${Date.now()}`, role: 'user', content: question, created_at: new Date().toISOString() },
          {
            id: resp.message_id,
            role: 'assistant',
            content: resp.answer,
            sources: resp.sources,
            context_type: resp.context_type,
            model_used: resp.model_used,
            created_at: new Date().toISOString(),
          },
        ];
      });

      setContextType(resp.context_type);

      // Clear screenshot context after use (one-shot)
      if (screenshotText) setScreenshotText(null);

      return resp;
    } catch (e) {
      setMessages(prev => prev.filter(m => m.id !== tempId));
      toast.error('Failed to send message');
      throw e;
    } finally {
      setIsLoading(false);
    }
  }, [chatId, screenshotText]);

  // ─── Upload files ──────────────────────────────────────────────────────────

  const uploadFiles = useCallback(async (files) => {
    if (!chatId) throw new Error('No active chat');
    const resp = await chatApi.uploadFilesToChat(chatId, files);
    // Merge new doc IDs (append, don't replace)
    const newDocs = resp.uploaded || [];
    setDocumentIds(prev => {
      const existing = new Set(prev);
      newDocs.forEach(d => existing.add(d.document_id));
      return [...existing];
    });
    setDocumentsInfo(prev => {
      const existing = new Map(prev.map(d => [d.id, d]));
      newDocs.forEach(d => existing.set(d.document_id, { id: d.document_id, name: d.original_name, status: d.status }));
      return [...existing.values()];
    });
    return resp;
  }, [chatId]);

  // ─── Screenshot ────────────────────────────────────────────────────────────

  const uploadScreenshot = useCallback(async (blob) => {
    if (!chatId) throw new Error('No active chat');
    const resp = await chatApi.uploadScreenshot(chatId, blob);
    setScreenshotText(resp.extracted_text || '');
    return resp;
  }, [chatId]);

  // ─── Knowledge base ────────────────────────────────────────────────────────

  const selectKnowledgeBase = useCallback(async (kb) => {
    if (!chatId) throw new Error('No active chat');
    await chatApi.setKnowledgeBase(chatId, kb.id);
    setKnowledgeBase(kb);
  }, [chatId]);

  const clearKnowledgeBase = useCallback(async () => {
    setKnowledgeBase(null);
  }, []);

  // ─── Reference chat ────────────────────────────────────────────────────────

  const selectReferenceChat = useCallback(async (ref) => {
    if (!chatId) throw new Error('No active chat');
    await chatApi.setReferenceChat(chatId, ref.id);
    setReferenceChat(ref);
  }, [chatId]);

  const clearReferenceChat = useCallback(() => setReferenceChat(null), []);

  return (
    <ChatContext.Provider value={{
      chatId,
      messages,
      documentIds,
      documentsInfo,
      knowledgeBase,
      referenceChat,
      screenshotText,
      isLoading,
      contextType,
      startNewChat,
      loadChat,
      sendMessage,
      uploadFiles,
      uploadScreenshot,
      selectKnowledgeBase,
      clearKnowledgeBase,
      selectReferenceChat,
      clearReferenceChat,
      setScreenshotText,
    }}>
      {children}
    </ChatContext.Provider>
  );
}

export const useChat = () => {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used within ChatProvider');
  return ctx;
};
