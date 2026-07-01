import client from './client';

export const getArchivedChats = () =>
  client.get('/chat/v2/archived').then(r => r.data);

export const archiveChats = (chatIds) =>
  client.post('/chat/v2/archive', { chat_ids: chatIds }).then(r => r.data);

export const unarchiveChats = (chatIds) =>
  client.post('/chat/v2/unarchive', { chat_ids: chatIds }).then(r => r.data);

export const updateProfile = (data) =>
  client.patch('/auth/profile', data).then(r => r.data);

export const getMe = () =>
  client.get('/auth/me').then(r => r.data);
