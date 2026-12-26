const TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  constructor(status, { code, message, details = [] }) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function toApiError(res) {
  // A proxy in front of the API may answer with something other than the shared format.
  const body = await res.json().catch(() => null);
  return new ApiError(
    res.status,
    body?.error ?? { code: 'UNEXPECTED', message: `The server answered with ${res.status}` },
  );
}

export function createApi(baseUrl, { token, onSignedOut } = {}) {
  async function send(path, { headers, ...options }) {
    let res;
    try {
      res = await fetch(baseUrl + path, {
        ...options,
        headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) },
      });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      throw new ApiError(0, {
        code: 'UNREACHABLE',
        message: 'Cannot reach the server. Check your connection and try again.',
      });
    }
    if (res.ok) return res;
    if (res.status === 401 && token) onSignedOut?.();
    throw await toApiError(res);
  }

  const limited = (signal) =>
    AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]);

  return {
    async get(path, signal) {
      return (await send(path, { signal: limited(signal) })).json();
    },
    async post(path, body, { headers, signal } = {}) {
      const res = await send(path, {
        method: 'POST',
        headers: { ...headers, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
        signal: limited(signal),
      });
      return res.json();
    },
    // No timeout: a stream stays open. The reader watches for silence instead.
    async stream(path, signal) {
      return (await send(path, { signal })).body;
    },
  };
}
