// Outbound-only client for the XProFlow API (TLS; the agent opens no ports).
const { validateServer } = require('./config');

class ApiError extends Error {
  constructor(status, code) {
    super(`api_${status}_${code}`);
    this.status = status;
    this.code = code;
  }
}

function createApi(server, token) {
  const origin = validateServer(server);
  return async function call(pathname, body) {
    const res = await fetch(`${origin}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(30000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.error || 'request_failed');
    return data;
  };
}

module.exports = { createApi, ApiError };
