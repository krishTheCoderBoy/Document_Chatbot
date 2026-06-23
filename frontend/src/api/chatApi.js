import client from './client';

// ─── Chat lifecycle ───────────────────────────────────────────────────────────

export const createChat = () =>
  client.post('/chat/create').then(r => r.data);

export const sendMessage = (chatId, question, options = {}) =>
  client.post('/chat/message', {
    chat_id: chatId,
    question,
    top_k: options.topK ?? 6,
    model_id: options.modelId ?? null,
    screenshot_text: options.screenshotText ?? null,
  }).then(r => r.data);

export const getChat = (chatId) =>
  client.get(`/chat/${chatId}`).then(r => r.data);

export const deleteChat = (chatId) =>
  client.delete(`/chat/${chatId}`).then(r => r.data);

// ─── History ──────────────────────────────────────────────────────────────────

export const getChatHistory = () =>
  client.get('/chat/history').then(r => r.data);

// ─── File upload into chat ────────────────────────────────────────────────────

export const uploadFilesToChat = (chatId, files, onProgress) => {
  const form = new FormData();
  form.append('chat_id', chatId);
  files.forEach(f => form.append('files', f));
  return client.post('/chat/upload-files', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: onProgress,
  }).then(r => r.data);
};

// ─── Search ───────────────────────────────────────────────────────────────────

export const searchFiles = (chatId, query, topK = 10) =>
  client.post('/chat/search-files', { chat_id: chatId, query, top_k: topK }).then(r => r.data);

// ─── Screenshot ───────────────────────────────────────────────────────────────

export const uploadScreenshot = (chatId, blob) => {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('screenshot', blob, 'screenshot.png');
  return client.post('/chat/screenshot', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data);
};

// ─── Reference chat ───────────────────────────────────────────────────────────

export const setReferenceChat = (chatId, referenceChatId) =>
  client.post('/chat/reference', {
    chat_id: chatId,
    reference_chat_id: referenceChatId,
  }).then(r => r.data);

// ─── Knowledge base in chat ───────────────────────────────────────────────────

export const setKnowledgeBase = (chatId, kbId) =>
  client.post('/chat/set-knowledge-base', {
    chat_id: chatId,
    knowledge_base_id: kbId,
  }).then(r => r.data);

// ─── Voice ────────────────────────────────────────────────────────────────────

export const transcribeVoice = (audioBlob) => {
  const form = new FormData();
  form.append('audio', audioBlob, 'voice.webm');
  return client.post('/chat/voice', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data);
};

// ─── Models ───────────────────────────────────────────────────────────────────

export const getModels = () =>
  client.get('/chat/models/list').then(r => r.data);
