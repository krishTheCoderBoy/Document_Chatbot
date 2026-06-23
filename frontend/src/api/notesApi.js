import client from './client';

export const listNotes = () =>
  client.get('/notes/list').then(r => r.data);

export const getNote = (noteId) =>
  client.get(`/notes/${noteId}`).then(r => r.data);

export const createNote = (title, content, sourceChatId = null, sourceMessageId = null) =>
  client.post('/notes/create', {
    title,
    content,
    source_chat_id: sourceChatId,
    source_message_id: sourceMessageId,
  }).then(r => r.data);

export const updateNote = (noteId, title, content) =>
  client.patch(`/notes/${noteId}`, { title, content }).then(r => r.data);

export const deleteNote = (noteId) =>
  client.delete(`/notes/${noteId}`).then(r => r.data);

export const searchNotes = (query, topK = 8) =>
  client.post('/notes/search', { query, top_k: topK }).then(r => r.data);

export const chatFromNotes = (question, modelId = null, topK = 6) =>
  client.post('/notes/chat', { question, model_id: modelId, top_k: topK }).then(r => r.data);
