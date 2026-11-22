import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/[...path]/route';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('front-end API proxy', () => {
  it('routes to BUSINESS_API_URL and forwards the incoming request signal', async () => {
    vi.stubEnv('BUSINESS_API_URL', 'http://127.0.0.1:4142');
    const controller = new AbortController();
    const request = new Request('http://localhost:3000/api/v1/health?source=smoke', {
      method: 'GET',
      signal: controller.signal,
    });
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBe(request.signal);
      return Response.json({ status: 'ok' });
    });
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(String(fetchMock.mock.calls[0]?.[0]))
      .toBe('http://127.0.0.1:4142/api/v1/health?source=smoke');
  });

  it('returns a clear 503 when the backend fetch is cancelled', async () => {
    vi.stubEnv('BUSINESS_API_URL', 'http://127.0.0.1:4142');
    const controller = new AbortController();
    const request = new Request('http://localhost:3000/api/v1/health', {
      method: 'GET',
      signal: controller.signal,
    });
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.signal) throw new Error('proxy omitted abort signal');
      return await new Promise<Response>((_resolve, reject) => {
        if (init.signal?.aborted) reject(new DOMException('Aborted', 'AbortError'));
        else init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    });
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);

    const pending = GET(request);
    controller.abort();
    const response = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: '业务服务暂时无法连接，请保留本地草稿' });
  });
});
