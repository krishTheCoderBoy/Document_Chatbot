import client from './client';

export const listUsers = () =>
  client.get('/admin/users').then(r => r.data);

export const toggleAdmin = (userId) =>
  client.patch(`/admin/users/${userId}/toggle-admin`).then(r => r.data);

export const toggleActive = (userId) =>
  client.patch(`/admin/users/${userId}/toggle-active`).then(r => r.data);

export const getAnalytics = (period = '7d') =>
  client.get('/admin/analytics', { params: { period } }).then(r => r.data);

export const getAdminSettings = () =>
  client.get('/admin/settings').then(r => r.data);

export const updateAdminSettings = (data) =>
  client.patch('/admin/settings', data).then(r => r.data);
