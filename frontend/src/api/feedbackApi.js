import api from './client';

export const submitFeedback = (messageId, vote, modelUsed = null, source = 'new') =>
  api.post('/chat/v2/feedback', { message_id: messageId, vote, model_used: modelUsed, source })
    .then(r => r.data);

export const getMyFeedback = (messageId, source = 'new') =>
  api.get(`/chat/v2/feedback/${messageId}`, { params: { source } }).then(r => r.data);

export const getFeedbackAnalytics = (period = '7d') =>
  api.get('/admin/analytics/feedback', { params: { period } }).then(r => r.data);
