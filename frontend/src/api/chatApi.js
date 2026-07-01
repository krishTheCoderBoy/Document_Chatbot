import client from './client';

const BASE = '/chat/v2';

// ─── Chat lifecycle ───────────────────────────────────────────────────────────

export const createChat = () =>
  client.post(`${BASE}/create`).then(r => r.data);

export const sendMessage = (chatId, question, options = {}) =>
  client.post(`${BASE}/message`, {
    chat_id: chatId,
    question,
    top_k: options.topK ?? 6,
    model_id: options.modelId ?? null,
    screenshot_text: options.screenshotText ?? null,
    user_api_key_id: options.providerKeyId ?? null,
  }).then(r => r.data);

export const getChat = (chatId) =>
  client.get(`${BASE}/${chatId}`).then(r => r.data);

export const deleteChat = (chatId) =>
  client.delete(`${BASE}/${chatId}`).then(r => r.data);

// ─── History ──────────────────────────────────────────────────────────────────

export const getChatHistory = () =>
  client.get(`${BASE}/history`).then(r => r.data);

// ─── File upload into chat ────────────────────────────────────────────────────

export const uploadFilesToChat = (chatId, files, onProgress) => {
  const form = new FormData();
  form.append('chat_id', chatId);
  files.forEach(f => form.append('files', f));
  return client.post(`${BASE}/upload-files`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: onProgress,
  }).then(r => r.data);
};

// ─── Search ───────────────────────────────────────────────────────────────────

export const searchFiles = (chatId, query, topK = 10) =>
  client.post(`${BASE}/search-files`, { chat_id: chatId, query, top_k: topK }).then(r => r.data);

// ─── Screenshot ───────────────────────────────────────────────────────────────

export const uploadScreenshot = (chatId, blob) => {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('screenshot', blob, 'screenshot.png');
  return client.post(`${BASE}/screenshot`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data);
};

// ─── Reference chat ───────────────────────────────────────────────────────────

export const setReferenceChat = (chatId, referenceChatId) =>
  client.post(`${BASE}/reference`, {
    chat_id: chatId,
    reference_chat_id: referenceChatId,
  }).then(r => r.data);

// ─── Knowledge base in chat ───────────────────────────────────────────────────

export const setKnowledgeBase = (chatId, kbId) =>
  client.post(`${BASE}/set-knowledge-base`, {
    chat_id: chatId,
    knowledge_base_id: kbId,
  }).then(r => r.data);

// ─── Voice ────────────────────────────────────────────────────────────────────

export const transcribeVoice = (audioBlob) => {
  const form = new FormData();
  form.append('audio', audioBlob, 'voice.webm');
  return client.post(`${BASE}/voice`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data);
};

// ─── Create chat pre-linked to a document ────────────────────────────────────

export const createChatFromDocument = (documentId) =>
  client.post(`${BASE}/create-from-document`, { document_id: documentId }).then(r => r.data);

// ─── Models ───────────────────────────────────────────────────────────────────

export const getModels = () =>
  client.get(`${BASE}/models/list`).then(r => r.data);
