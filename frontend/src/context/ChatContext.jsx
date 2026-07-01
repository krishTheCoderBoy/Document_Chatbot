/**
 * ChatContext — per-chat independent state management.
 *
 * Architecture:
 *  - chatSessions: Map<chatId, ChatSession> — each chat keeps its own state
 *  - activeChatId: which chat is currently visible
 *  - streamingChats: Set<chatId> — tracks which chats are currently streaming
 *  - Switching chats never cancels a stream; the stream continues in the map
 */
import { createContext, useContext, useState, useCallback, useRef } from 'react';
import * as chatApi from '../api/chatApi';
import toast from 'react-hot-toast';
import { notifyResponseReady } from '../utils/notifications';

const ChatContext = createContext(null);

/** Reads the live "Enable notifications" preference from the same storage AuthContext persists to. */
function notificationsEnabled() {
  try { return JSON.parse(localStorage.getItem('user'))?.notifications_enabled !== false; }
  catch { return true; }
}

// Default empty session shape
const emptySession = (chatId = null) => ({
  chatId,
  title: 'New Chat',
  messages: [],
  documentIds: [],
  documentsInfo: [],
  knowledgeBase: null,
  referenceChat: null,
  screenshotText: null,
  contextType: null,
  streaming: false,
  streamingText: '',  // accumulates tokens for the active stream
});

export function ChatProvider({ children }) {
  // Map of chatId -> session object
  const [chatSessions, setChatSessions] = useState(new Map());
  const [activeChatId, setActiveChatId] = useState(null);
  // Track which chatIds are currently streaming (Set of ints)
  const streamingChats = useRef(new Set());

  // ─── Helpers ──────────────────────────────────────────────────────────────

  const getSession = useCallback((id) => {
    return chatSessions.get(id) ?? emptySession(id);
  }, [chatSessions]);

  const updateSession = useCallback((chatId, patch) => {
    setChatSessions(prev => {
      const next = new Map(prev);
      const existing = next.get(chatId) ?? emptySession(chatId);
      next.set(chatId, { ...existing, ...patch });
      return next;
    });
  }, []);

  const appendMessage = useCallback((chatId, msg) => {
    setChatSessions(prev => {
      const next = new Map(prev);
      const sess = next.get(chatId) ?? emptySession(chatId);
      next.set(chatId, { ...sess, messages: [...sess.messages, msg] });
      return next;
    });
  }, []);

  const updateLastAssistantMessage = useCallback((chatId, text, extras = {}) => {
    setChatSessions(prev => {
      const next = new Map(prev);
      const sess = next.get(chatId) ?? emptySession(chatId);
      const msgs = [...sess.messages];
      // Find last assistant message and update it
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === 'assistant') {
          msgs[i] = { ...msgs[i], content: text, ...extras };
          break;
        }
      }
      next.set(chatId, { ...sess, messages: msgs });
      return next;
    });
  }, []);

  // ─── New Chat ──────────────────────────────────────────────────────────────

  const startNewChat = useCallback(async () => {
    try {
      const data = await chatApi.createChat();
      const id = data.chat_id;
      setChatSessions(prev => {
        const next = new Map(prev);
        next.set(id, emptySession(id));
        return next;
      });
      setActiveChatId(id);
      return id;
    } catch (e) {
      toast.error('Failed to create new chat');
      throw e;
    }
  }, []);

  // ─── Load existing chat ────────────────────────────────────────────────────

  const loadChat = useCallback(async (id) => {
    // If already in map and has messages, just switch — don't re-fetch
    const existing = chatSessions.get(id);
    if (existing && existing.messages.length > 0) {
      setActiveChatId(id);
      return existing;
    }
    try {
      const data = await chatApi.getChat(id);
      const sess = {
        chatId: data.id,
        title: data.title,
        messages: data.messages || [],
        documentIds: data.document_ids || [],
        documentsInfo: data.documents || [],
        knowledgeBase: data.knowledge_base || null,
        referenceChat: data.reference_chat || null,
        screenshotText: null,
        contextType: null,
        streaming: false,
        streamingText: '',
      };
      setChatSessions(prev => {
        const next = new Map(prev);
        next.set(id, sess);
        return next;
      });
      setActiveChatId(id);
      return sess;
    } catch (e) {
      toast.error('Failed to load chat');
      throw e;
    }
  }, [chatSessions]);

  // ─── Send message (SSE streaming) ─────────────────────────────────────────

  const sendMessage = useCallback(async (question, modelId = null, providerKeyId = null) => {
    const chatId = activeChatId;
    if (!chatId) throw new Error('No active chat');

    const tempUserMsgId = `u_${Date.now()}`;
    const tempBotMsgId  = `b_${Date.now()}`;

    // Optimistic: add user message + empty assistant placeholder
    setChatSessions(prev => {
      const next = new Map(prev);
      const sess = next.get(chatId) ?? emptySession(chatId);
      next.set(chatId, {
        ...sess,
        streaming: true,
        streamingText: '',
        messages: [
          ...sess.messages,
          { id: tempUserMsgId, role: 'user', content: question, created_at: new Date().toISOString() },
          { id: tempBotMsgId, role: 'assistant', content: '', streaming: true, created_at: new Date().toISOString() },
        ],
      });
      return next;
    });

    streamingChats.current.add(chatId);

    // Get screenshot text from session at time of send (before setState updates)
    const sess = chatSessions.get(chatId) ?? emptySession(chatId);
    const token = localStorage.getItem('token');
    const ctrl = new AbortController();

    // Store the abort controller so we could cancel if truly needed (but we don't on nav)
    setChatSessions(prev => {
      const next = new Map(prev);
      const s = next.get(chatId) ?? emptySession(chatId);
      next.set(chatId, { ...s, _abortCtrl: ctrl });
      return next;
    });

    fetch(`http://localhost:8000/chat/v2/message/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({
        chat_id: chatId,
        question,
        model_id: modelId || null,
        screenshot_text: sess.screenshotText || null,
        top_k: 6,
        user_api_key_id: providerKeyId || null,
      }),
      signal: ctrl.signal,
    }).then(async (res) => {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const payload = JSON.parse(line.slice(6));

            if (payload.error) {
              setChatSessions(prev => {
                const next = new Map(prev);
                const s = next.get(chatId) ?? emptySession(chatId);
                const msgs = s.messages.map(m =>
                  m.id === tempBotMsgId
                    ? { ...m, content: `Error: ${payload.error}`, streaming: false }
                    : m
                );
                next.set(chatId, { ...s, messages: msgs, streaming: false, streamingText: '' });
                return next;
              });
              streamingChats.current.delete(chatId);
              return;
            }

            if (!payload.done) {
              accumulated += payload.token || '';
              // Update streaming placeholder in this chat's session
              setChatSessions(prev => {
                const next = new Map(prev);
                const s = next.get(chatId) ?? emptySession(chatId);
                const msgs = s.messages.map(m =>
                  m.id === tempBotMsgId
                    ? { ...m, content: accumulated, streaming: true }
                    : m
                );
                next.set(chatId, { ...s, messages: msgs, streamingText: accumulated });
                return next;
              });
            } else {
              // Stream finished — finalize message
              const finalContent = accumulated;
              const contextType = payload.context_type || 'document';
              const modelUsed = payload.model_used || '';
              const sources = payload.sources || [];
              const realMsgId = payload.message_id || tempBotMsgId; // real DB id

              setChatSessions(prev => {
                const next = new Map(prev);
                const s = next.get(chatId) ?? emptySession(chatId);
                const msgs = s.messages.map(m =>
                  m.id === tempBotMsgId
                    ? { ...m, id: realMsgId, content: finalContent, streaming: false, context_type: contextType, model_used: modelUsed, sources }
                    : m
                );
                // Clear screenshot text after use
                next.set(chatId, {
                  ...s,
                  messages: msgs,
                  streaming: false,
                  streamingText: '',
                  contextType,
                  screenshotText: null,
                });
                return next;
              });
              streamingChats.current.delete(chatId);
              notifyResponseReady({ body: finalContent, notificationsEnabled: notificationsEnabled() });
            }
          } catch (_) {
            // malformed SSE line — skip
          }
        }
      }
    }).catch((err) => {
      if (err.name === 'AbortError') return; // intentional cancel
      toast.error('Streaming connection lost');
      setChatSessions(prev => {
        const next = new Map(prev);
        const s = next.get(chatId) ?? emptySession(chatId);
        const msgs = s.messages.map(m =>
          m.id === tempBotMsgId
            ? { ...m, content: 'Connection error. Please retry.', streaming: false }
            : m
        );
        next.set(chatId, { ...s, messages: msgs, streaming: false, streamingText: '' });
        return next;
      });
      streamingChats.current.delete(chatId);
    });

  }, [activeChatId, chatSessions]);

  // ─── Send compare message (two models side by side) ───────────────────────

  const sendCompareMessage = useCallback(async (question, modelA, modelB) => {
    const chatId = activeChatId;
    if (!chatId) throw new Error('No active chat');

    const tempUserId = `u_${Date.now()}`;
    const tempCmpId  = `cmp_${Date.now()}`;

    setChatSessions(prev => {
      const next = new Map(prev);
      const sess = next.get(chatId) ?? emptySession(chatId);
      next.set(chatId, {
        ...sess,
        streaming: true,
        messages: [
          ...sess.messages,
          { id: tempUserId, role: 'user', content: question, created_at: new Date().toISOString() },
          {
            id: tempCmpId, role: 'compare', created_at: new Date().toISOString(),
            slotA: { content: '', streaming: true, model_used: modelA },
            slotB: { content: '', streaming: true, model_used: modelB },
          },
        ],
      });
      return next;
    });

    streamingChats.current.add(chatId);
    const sess = chatSessions.get(chatId) ?? emptySession(chatId);
    const token = localStorage.getItem('token');

    fetch(`http://localhost:8000/chat/v2/message/compare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({
        chat_id: chatId,
        question,
        model_a: modelA,
        model_b: modelB,
        screenshot_text: sess.screenshotText || null,
        top_k: 6,
      }),
    }).then(async (res) => {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let accA = '', accB = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = decoder.decode(value, { stream: true }).split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const payload = JSON.parse(line.slice(6));
            const slot = payload.slot; // "A" or "B"
            if (!slot) continue;

            if (!payload.done) {
              if (slot === 'A') accA += payload.token || '';
              else              accB += payload.token || '';
              setChatSessions(prev => {
                const next = new Map(prev);
                const s = next.get(chatId) ?? emptySession(chatId);
                const msgs = s.messages.map(m =>
                  m.id === tempCmpId
                    ? {
                        ...m,
                        slotA: slot === 'A' ? { ...m.slotA, content: accA, streaming: true } : m.slotA,
                        slotB: slot === 'B' ? { ...m.slotB, content: accB, streaming: true } : m.slotB,
                      }
                    : m
                );
                next.set(chatId, { ...s, messages: msgs });
                return next;
              });
            } else {
              const modelUsed = payload.model_used || '';
              const doneA = slot === 'A';
              const doneB = slot === 'B';
              setChatSessions(prev => {
                const next = new Map(prev);
                const s = next.get(chatId) ?? emptySession(chatId);
                const msgs = s.messages.map(m => {
                  if (m.id !== tempCmpId) return m;
                  const newSlotA = doneA ? { ...m.slotA, content: accA, streaming: false, model_used: modelUsed } : m.slotA;
                  const newSlotB = doneB ? { ...m.slotB, content: accB, streaming: false, model_used: modelUsed } : m.slotB;
                  const bothDone = !newSlotA.streaming && !newSlotB.streaming;
                  return { ...m, slotA: newSlotA, slotB: newSlotB, streaming: !bothDone };
                });
                const allDone = msgs.find(m => m.id === tempCmpId)?.streaming === false;
                next.set(chatId, { ...s, messages: msgs, streaming: allDone ? false : s.streaming, screenshotText: allDone ? null : s.screenshotText });
                return next;
              });
            }
          } catch (_) { /* skip malformed */ }
        }
      }
      streamingChats.current.delete(chatId);
    }).catch((err) => {
      if (err.name === 'AbortError') return;
      toast.error('Compare stream lost');
      setChatSessions(prev => {
        const next = new Map(prev);
        const s = next.get(chatId) ?? emptySession(chatId);
        const msgs = s.messages.map(m =>
          m.id === tempCmpId
            ? { ...m, slotA: { ...m.slotA, content: 'Error', streaming: false }, slotB: { ...m.slotB, content: 'Error', streaming: false } }
            : m
        );
        next.set(chatId, { ...s, messages: msgs, streaming: false });
        return next;
      });
      streamingChats.current.delete(chatId);
    });
  }, [activeChatId, chatSessions]);

  // ─── Upload files ──────────────────────────────────────────────────────────

  const uploadFiles = useCallback(async (files, chatId) => {
    const id = chatId ?? activeChatId;
    if (!id) throw new Error('No active chat');
    const resp = await chatApi.uploadFilesToChat(id, files);
    const newDocs = resp.uploaded || [];
    setChatSessions(prev => {
      const next = new Map(prev);
      const sess = next.get(id) ?? emptySession(id);
      const existingIds = new Set(sess.documentIds);
      const existingInfoMap = new Map(sess.documentsInfo.map(d => [d.id, d]));
      newDocs.forEach(d => {
        existingIds.add(d.document_id);
        existingInfoMap.set(d.document_id, { id: d.document_id, name: d.original_name, status: d.status });
      });
      next.set(id, {
        ...sess,
        documentIds: [...existingIds],
        documentsInfo: [...existingInfoMap.values()],
      });
      return next;
    });
    return resp;
  }, [activeChatId]);

  // ─── Screenshot ────────────────────────────────────────────────────────────

  const uploadScreenshot = useCallback(async (blob, chatId) => {
    const id = chatId ?? activeChatId;
    if (!id) throw new Error('No active chat');
    const resp = await chatApi.uploadScreenshot(id, blob);
    updateSession(id, { screenshotText: resp.extracted_text || '' });
    return resp;
  }, [activeChatId, updateSession]);

  const clearScreenshot = useCallback((chatId) => {
    const id = chatId ?? activeChatId;
    if (id) updateSession(id, { screenshotText: null });
  }, [activeChatId, updateSession]);

  // ─── KB / reference ───────────────────────────────────────────────────────

  const selectKnowledgeBase = useCallback(async (kb, chatId) => {
    const id = chatId ?? activeChatId;
    if (!id) throw new Error('No active chat');
    await chatApi.setKnowledgeBase(id, kb.id);
    updateSession(id, { knowledgeBase: kb });
  }, [activeChatId, updateSession]);

  const selectReferenceChat = useCallback(async (ref, chatId) => {
    const id = chatId ?? activeChatId;
    if (!id) throw new Error('No active chat');
    await chatApi.setReferenceChat(id, ref.id);
    updateSession(id, { referenceChat: ref });
  }, [activeChatId, updateSession]);

  // ─── Delete chat ───────────────────────────────────────────────────────────

  const deleteChatSession = useCallback(async (chatId) => {
    await chatApi.deleteChat(chatId);
    setChatSessions(prev => {
      const next = new Map(prev);
      next.delete(chatId);
      return next;
    });
    if (activeChatId === chatId) setActiveChatId(null);
  }, [activeChatId]);

  // ─── Active session shortcut ───────────────────────────────────────────────

  const activeSession = activeChatId ? (chatSessions.get(activeChatId) ?? emptySession(activeChatId)) : emptySession();

  return (
    <ChatContext.Provider value={{
      // Active chat conveniences
      activeChatId,
      activeSession,
      chatId: activeChatId,  // alias for backward compat
      messages: activeSession.messages,
      documentsInfo: activeSession.documentsInfo,
      documentIds: activeSession.documentIds,
      knowledgeBase: activeSession.knowledgeBase,
      referenceChat: activeSession.referenceChat,
      screenshotText: activeSession.screenshotText,
      isLoading: activeSession.streaming,
      contextType: activeSession.contextType,
      // Session map access
      chatSessions,
      getSession,
      // Actions
      startNewChat,
      loadChat,
      sendMessage,
      sendCompareMessage,
      uploadFiles,
      uploadScreenshot,
      clearScreenshot,
      selectKnowledgeBase,
      selectReferenceChat,
      deleteChatSession,
      setActiveChatId,
      updateSession,
      // Streaming registry
      streamingChats: streamingChats.current,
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
