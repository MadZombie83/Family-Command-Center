export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  current?: unknown;

  constructor(status: number, code: string, message: string, extra?: { details?: unknown; current?: unknown }) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = extra?.details;
    this.current = extra?.current;
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface RequestOptions {
  idempotencyKey?: string;
  signal?: AbortSignal;
  device?: 'web' | 'tv';
}

async function request<T>(method: Method, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(options.idempotencyKey ? { 'idempotency-key': options.idempotencyKey } : {}),
        ...(options.device === 'tv' ? { 'x-fcc-device': 'tv' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: options.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'network', 'Cannot reach the household server. Check the connection and try again.');
  }

  const text = await response.text();
  const payload = text ? safeJson(text) : null;

  if (!response.ok) {
    const error = payload as { error?: string; message?: string; details?: unknown; current?: unknown } | null;
    if (path !== '/api/bootstrap' && (response.status === 401 && error?.error !== 'viewer_credentials' || error?.error === 'invitation_required')) {
      window.dispatchEvent(new CustomEvent('fcc:unauthorized'));
    }
    throw new ApiError(response.status, error?.error ?? 'error', error?.message ?? `Request failed (${response.status})`, {
      details: error?.details,
      current: error?.current,
    });
  }
  return (payload ?? {}) as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, undefined, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('POST', path, body, options),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PATCH', path, body, options),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PUT', path, body, options),
  del: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, undefined, options),
};

export function newIdempotencyKey(): string {
  return `mut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
