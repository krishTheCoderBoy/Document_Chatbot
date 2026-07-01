import client from './client';

const BASE = '/providers';

export const listProviders = () =>
  client.get(`${BASE}/list`).then(r => r.data);

export const addProvider = (payload) =>
  client.post(`${BASE}/add`, payload).then(r => r.data);

export const testProvider = (payload) =>
  client.post(`${BASE}/test`, payload).then(r => r.data);

export const removeProvider = (id) =>
  client.delete(`${BASE}/remove/${id}`).then(r => r.data);

export const toggleProviderActive = (id) =>
  client.patch(`${BASE}/${id}/toggle-active`).then(r => r.data);

export const getUsageStatistics = () =>
  client.get(`${BASE}/usage/statistics`).then(r => r.data);
