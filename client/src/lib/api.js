// Thin fetch wrapper. The session lives in an httpOnly cookie; every state-changing
// request carries the X-Requested-With header the server requires (CSRF defence).

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    const e = body?.error || {};
    this.fields = e.fields || (e.details?.field ? { [e.details.field]: e.message } : {});
  }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

function qs(params) {
  if (!params) return '';
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function request(method, url, { body, params, headers } = {}) {
  const res = await fetch(`/api${url}${qs(params)}`, {
    method,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'X-Requested-With': 'campus-meals',
      ...(localStorage.getItem('campus-meals-organization')
        ? { 'X-Organization': localStorage.getItem('campus-meals-organization') }
        : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/login')) onUnauthorized();
    throw new ApiError(res.status, data);
  }
  return data;
}

export const api = {
  get: (url, params) => request('GET', url, { params }),
  post: (url, body, opts) => request('POST', url, { body: body ?? {}, ...opts }),
  patch: (url, body) => request('PATCH', url, { body }),
};

/** Build a native browser download URL for a report export. */
export function exportUrl(path, params) {
  return `/api${path}${qs(params)}`;
}

export function newIdempotencyKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
