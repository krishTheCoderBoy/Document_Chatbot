import client from './client';

export const listKnowledgeBases = () =>
  client.get('/knowledge-base/list').then(r => r.data);

export const getKnowledgeBase = (kbId) =>
  client.get(`/knowledge-base/${kbId}`).then(r => r.data);

export const getKBForDocument = (documentId) =>
  client.get(`/knowledge-base/for-document/${documentId}`).then(r => r.data);

export const createKnowledgeBase = (name, description, documentIds) =>
  client.post('/knowledge-base/create-from-document', {
    name,
    description,
    document_ids: documentIds,
  }).then(r => r.data);

// Upload a new file directly into an existing KB (appends, never rebuilds)
export const uploadDocumentToKB = (kbId, file, onProgress) => {
  const form = new FormData();
  form.append('file', file);
  return client.post(`/knowledge-base/${kbId}/upload`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: onProgress,
  }).then(r => r.data);
};

// Add an already-processed document (by id) into an existing KB
export const addDocumentToKB = (kbId, documentId) =>
  client.post(`/knowledge-base/${kbId}/add-document`, {
    document_id: documentId,
  }).then(r => r.data);

export const deleteKnowledgeBase = (kbId) =>
  client.delete(`/knowledge-base/${kbId}`).then(r => r.data);
