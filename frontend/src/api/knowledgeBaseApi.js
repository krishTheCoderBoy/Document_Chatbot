import client from './client';

export const listKnowledgeBases = () =>
  client.get('/knowledge-base/list').then(r => r.data);

export const getKnowledgeBase = (kbId) =>
  client.get(`/knowledge-base/${kbId}`).then(r => r.data);

export const createKnowledgeBase = (name, description, documentIds) =>
  client.post('/knowledge-base/create-from-document', {
    name,
    description,
    document_ids: documentIds,
  }).then(r => r.data);

export const deleteKnowledgeBase = (kbId) =>
  client.delete(`/knowledge-base/${kbId}`).then(r => r.data);

export const addDocumentToKB = (kbId, documentId) =>
  client.post(`/knowledge-base/${kbId}/add-document`, {
    document_id: documentId,
  }).then(r => r.data);
