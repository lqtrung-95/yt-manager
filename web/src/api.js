async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {})
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Lỗi HTTP ${res.status}`);
  return json;
}

export const api = {
  state: () => request('GET', '/api/state'),
  advice: () => request('GET', '/api/advice'),
  channels: () => request('GET', '/api/channels'),
  channel: (id) => request('GET', `/api/channels/${id}`),
  refresh: (id) => request('POST', `/api/channels/${id}/refresh`),
  refreshAll: () => request('POST', '/api/refresh-all'),
  updateChannel: (id, patch) => request('POST', `/api/channels/${id}`, patch),
  removeChannel: (id) => request('DELETE', `/api/channels/${id}`),
  saveConfig: (patch) => request('POST', '/api/config', patch),
  uploads: () => request('GET', '/api/uploads'),
  scan: () => request('POST', '/api/uploads/scan'),
  netcheck: () => request('GET', '/api/netcheck'),
  linkNew: (id, videoId = null) => request('POST', `/api/uploads/${id}/link-new`, { videoId }),
  dismissBroken: (id) => request('POST', `/api/uploads/${id}/dismiss-broken`, {}),
  reupload: (id, start = true) => request('POST', `/api/uploads/${id}/reupload`, { start }),
  checkVideos: (ids = null, force = true) => request('POST', '/api/uploads/check-videos', { ids, force }),
  startUploads: (ids, force = false) => request('POST', '/api/uploads/start', { ids, force }),
  qc: (ids) => request('POST', '/api/uploads/qc', { ids }),
  cancelUpload: (id) => request('POST', `/api/uploads/${id}/cancel`),
  openFolder: (id) => request('POST', `/api/uploads/${id}/open`),
  uploadLog: () => request('GET', '/api/uploads/log'),
  markDone: (id, videoId) => request('POST', `/api/uploads/${id}/mark-done`, { videoId }),
  postComment: (id) => request('POST', `/api/uploads/${id}/comment`, {}),
  captionsTopExport: (id) => request('POST', `/api/uploads/${id}/captions-top-export`, {}),
  captionsTopManual: (id) => request('POST', `/api/uploads/${id}/captions-top-manual`, {}),
  replaceThumbnail: (id) => request('POST', `/api/uploads/${id}/thumbnail-set`, {}),
  captionsTop: (id) => request('POST', `/api/uploads/${id}/captions-top`, {}),
  relatedOptions: (id) => request('GET', `/api/uploads/${id}/related`),
  setRelated: (id, body) => request('POST', `/api/uploads/${id}/related`, body),
  syncRelated: (id) => request('POST', `/api/uploads/${id}/related-sync`, {}),
  markRelatedAttached: (id, attached = true) => request('POST', `/api/uploads/${id}/related-attached`, { attached }),
  markPinned: (id) => request('POST', `/api/uploads/${id}/pinned`, {}),
  pushExtras: (id) => request('POST', `/api/uploads/${id}/push-extras`, {}),
  social: () => request('GET', '/api/social'),
  socialConfig: (patch) => request('POST', '/api/social/config', patch),
  socialLink: (body) => request('POST', '/api/social/link', body),
  threadsFinish: (url) => request('POST', '/api/social/threads/finish', { url }),
  threadsRemove: (userId) => request('POST', '/api/social/threads/remove', { userId }),
  blueskyConnect: (body) => request('POST', '/api/social/bluesky/connect', body),
  blueskyRemove: (did) => request('POST', '/api/social/bluesky/remove', { did }),
  socialDisconnect: (platform) => request('POST', '/api/social/disconnect', { platform }),
  socialPost: (body) => request('POST', '/api/social/post', body),
  socialRetry: (id) => request('POST', `/api/social/posts/${id}/retry`, {}),
  socialCancel: (id) => request('POST', `/api/social/posts/${id}/cancel`, {}),
  socialManual: (id) => request('POST', `/api/social/posts/${id}/manual`, {}),
  rejectMatch: (id, videoId) => request('POST', `/api/uploads/${id}/reject-match`, { videoId })
};
