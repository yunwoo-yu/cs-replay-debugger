import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRecorder } from '../src/recorder.ts';
import {
  BEACON_MAX_BYTES,
  PENDING_SESSIONS_KEY,
  clearPendingSessions,
  enqueuePendingSession,
  flushPendingSessions,
  readPendingSessions,
  sendSession,
} from '../src/auto-report.ts';
import type { NetworkEvent, Session } from '../src/types.ts';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'sess-1',
    title: 't',
    appName: '앱',
    category: 'c',
    tags: [],
    scenario: '',
    startedAt: '2026-12-20T00:00:00.000Z',
    durationMs: 0,
    env: { url: 'https://app.test', source: 'live' },
    initialState: { screen: 's', fields: {}, flags: [] },
    events: [],
    ...overrides,
  };
}

function makeBigSession(bytes: number): Session {
  const session = makeSession({ id: 'big-sess' });
  session.events = [
    {
      id: 'ev-001',
      t: 0,
      type: 'network',
      method: 'GET',
      url: '/api/big',
      status: 200,
      durationMs: 10,
      responseBody: 'x'.repeat(bytes),
    },
  ];
  return session;
}

describe('recorder SDK — 링 버퍼·자동 캡처·자동 전송', () => {
  const originalBeacon = (window.navigator as Navigator & { sendBeacon?: unknown }).sendBeacon;
  const originalFetch = window.fetch;

  afterEach(() => {
    if (originalBeacon === undefined) {
      Reflect.deleteProperty(window.navigator as unknown as Record<string, unknown>, 'sendBeacon');
    } else {
      Object.defineProperty(window.navigator, 'sendBeacon', { value: originalBeacon, configurable: true, writable: true });
    }
    window.fetch = originalFetch;
    clearPendingSessions();
  });

  it('maxEvents 링 버퍼는 최근 N개 이벤트만 유지한다', () => {
    let now = 0;
    const recorder = createRecorder({
      appName: 'ring-buffer',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureErrors: false,
      win: window,
      maxEvents: 3,
    });
    recorder.start();
    recorder.navigate('/a');
    now = 10;
    recorder.navigate('/b');
    now = 20;
    recorder.navigate('/c');
    now = 30;
    recorder.navigate('/d');

    const session = recorder.stop();
    expect(session.events).toHaveLength(3);
    expect(session.events.map((event) => (event.type === 'route' ? event.path : ''))).toEqual(['/b', '/c', '/d']);
  });

  it('기본 maxEvents 는 200개다', () => {
    let now = 0;
    const recorder = createRecorder({
      appName: 'ring-default',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureErrors: false,
      win: window,
    });
    recorder.start();
    for (let index = 0; index < 250; index += 1) {
      now += 1;
      recorder.navigate(`/p/${index}`);
    }
    const session = recorder.stop();
    expect(session.events).toHaveLength(200);
    expect(session.events[0]).toMatchObject({ type: 'route', path: '/p/50' });
    expect(session.events.at(-1)).toMatchObject({ type: 'route', path: '/p/249' });
  });

  it('unhandled error 가 터지면 최근 컨텍스트를 자동 캡처하고 쿨다운 동안 중복 캡처를 막는다', () => {
    let now = 0;
    const captures: Session[] = [];
    const recorder = createRecorder({
      appName: 'auto-error',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      win: window,
      autoReport: { on: ['error'], cooldownMs: 1000, onCapture: (session) => captures.push(session) },
    });
    recorder.start();
    recorder.navigate('/checkout');
    now = 100;
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new Error('boom') }));

    expect(captures).toHaveLength(1);
    expect(captures[0]?.tags).toContain('auto-capture');
    expect(captures[0]?.events.some((event) => event.type === 'error')).toBe(true);
    expect(captures[0]?.events.some((event) => event.type === 'route' && event.path === '/checkout')).toBe(true);

    // 쿨다운(1000ms) 안의 연속 오류는 중복 캡처하지 않는다
    now = 500;
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom-2', error: new Error('boom-2') }));
    expect(captures).toHaveLength(1);

    // 쿨다운이 지나면 다시 캡처한다
    now = 1200;
    const rejection = new Event('unhandledrejection') as Event & { reason?: unknown };
    rejection.reason = new TypeError('cannot read');
    window.dispatchEvent(rejection);
    expect(captures).toHaveLength(2);
    expect(captures[1]?.events.some((event) => event.type === 'error' && event.kind === 'unhandledrejection')).toBe(true);
    recorder.stop();
  });

  it('HTTP 5xx·401 응답에서 자동 캡처하고 on 으로 지정한 신호만 반응한다', async () => {
    let now = 0;
    let nextStatus = 500;
    const captures: Session[] = [];
    const recorder = createRecorder({
      appName: 'auto-http',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      autoReport: { on: ['5xx', '401'], cooldownMs: 100, onCapture: (session) => captures.push(session) },
      transport: async () => new Response('{"error":"x"}', { status: nextStatus }),
    });
    recorder.start();

    await window.fetch('https://api.test/a');
    expect(captures).toHaveLength(1);
    const capturedNet = captures[0]?.events.find((event): event is NetworkEvent => event.type === 'network');
    expect(capturedNet?.status).toBe(500);

    now = 200;
    nextStatus = 401;
    await window.fetch('https://api.test/b');
    expect(captures).toHaveLength(2);

    now = 400;
    nextStatus = 200;
    await window.fetch('https://api.test/c');
    expect(captures).toHaveLength(2);
    recorder.stop();

    // on 에 없는 신호는 무시한다
    let now2 = 0;
    const only5xx: Session[] = [];
    const recorder2 = createRecorder({
      appName: 'auto-http-filter',
      root: document,
      clock: () => now2,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      autoReport: { on: ['5xx'], onCapture: (session) => only5xx.push(session) },
      transport: async () => new Response('{}', { status: 401 }),
    });
    recorder2.start();
    now2 = 50;
    await window.fetch('https://api.test/d');
    expect(only5xx).toHaveLength(0);
    recorder2.stop();
  });

  it('autoReport.on: [] 빈 배열이면 자동 트리거를 완전히 끈다 (L-6)', async () => {
    let now = 0;
    const captures: Session[] = [];
    const recorder = createRecorder({
      appName: 'auto-off',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      autoReport: { on: [], onCapture: (session) => captures.push(session) },
      transport: async () => new Response('{}', { status: 500 }),
    });
    recorder.start();
    await window.fetch('https://api.test/a');
    now = 50;
    recorder.recordError({ kind: 'uncaught', message: 'boom' });
    expect(captures).toHaveLength(0);
    recorder.stop();
  });

  it('autoReport.endpoint 자동 전송은 일반 fetch(compact JSON)를 쓰고 onSendError·보류 큐로 실패를 보존한다', async () => {
    let now = 0;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 201 }));
    window.fetch = fetchMock as unknown as typeof fetch;
    const captured: Session[] = [];
    const sendErrors: unknown[] = [];
    const recorder = createRecorder({
      appName: 'auto-send',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      envUrl: 'https://app.test/checkout',
      autoReport: {
        on: ['5xx'],
        endpoint: '/api/sessions',
        onCapture: (session) => captured.push(session),
        onSendError: (error) => sendErrors.push(error),
      },
      transport: async () => new Response('{"error":"PG_INTERNAL_ERROR"}', { status: 503 }),
    });
    recorder.start();
    now = 120;
    await window.fetch('https://app.test/api/payments/confirm', { method: 'POST', body: '{"amount":39000}' });
    await flush();
    await flush();

    expect(captured).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/sessions');
    expect(init).toMatchObject({ method: 'POST', keepalive: true });
    // compact JSON: 줄바꿈·들여쓰기 없는 한 줄
    expect(String(init.body)).not.toContain('\n');
    const parsed = JSON.parse(String(init.body)) as { format: string; session: Session };
    expect(parsed.format).toBe('cs-replay-session');
    expect(parsed.session.tags).toContain('auto-capture');
    expect(parsed.session.events.some((event) => event.type === 'network' && event.status === 503)).toBe(true);
    expect(sendErrors).toHaveLength(0);
    expect(readPendingSessions()).toHaveLength(0);
    recorder.stop();
  });

  it('자동 전송이 실패하면 onSendError 를 부르고 localStorage 보류 큐에 저장하며 start() 시 자동 flush 한다', async () => {
    let now = 0;
    const failingFetch = vi.fn(async () => {
      throw new TypeError('offline');
    });
    window.fetch = failingFetch as unknown as typeof fetch;
    const sendErrors: Array<{ session: Session; endpoint: string; reason: string }> = [];
    const recorder = createRecorder({
      appName: 'auto-fail',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      autoReport: {
        on: ['5xx'],
        endpoint: '/api/sessions',
        onSendError: (error) => sendErrors.push(error),
      },
      transport: async () => new Response('{}', { status: 500 }),
    });
    recorder.start();
    await window.fetch('https://app.test/api/x');
    await flush();
    await flush();
    await flush();

    expect(sendErrors).toHaveLength(1);
    expect(sendErrors[0]?.endpoint).toBe('/api/sessions');
    const queued = JSON.parse(window.localStorage.getItem(PENDING_SESSIONS_KEY) ?? '[]') as unknown[];
    expect(queued).toHaveLength(1);
    recorder.stop();

    // 다음 start() 에서 온라인 복구 + 성공 fetch 로 보류 큐가 flush 된다
    const okFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 201 }));
    window.fetch = okFetch as unknown as typeof fetch;
    const recorder2 = createRecorder({
      appName: 'auto-retry',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      autoReport: { on: ['5xx'], endpoint: '/api/sessions' },
      transport: async () => new Response('{}', { status: 200 }),
    });
    recorder2.start();
    await flush();
    await flush();
    await flush();
    expect(okFetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(window.localStorage.getItem(PENDING_SESSIONS_KEY) ?? '[]')).toHaveLength(0);
    recorder2.stop();
  });

  it('sendSession 은 64KB 이하 & background 일 때만 sendBeacon 을 쓴다', async () => {
    const beacon = vi.fn(() => true);
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beacon, configurable: true, writable: true });
    const small = makeSession();
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));

    await expect(sendSession(small, '/api/sessions', { win: window, background: true, fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toBe(true);
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    const [url, body] = beacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe('/api/sessions');
    expect(body.type).toBe('application/json');
    expect(await body.text()).not.toContain('\n');

    // background 가 아니면(일반 경로) beacon 을 쓰지 않고 fetch POST(keepalive) 를 쓴다
    beacon.mockClear();
    await expect(sendSession(small, '/api/sessions', { win: window, background: false, fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toBe(true);
    expect(beacon).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init).toMatchObject({ method: 'POST', keepalive: true });
  });

  it('sendSession 은 64KB 초과 페이로드에 sendBeacon/keepalive 를 쓰지 않고 일반 fetch 로 보낸다', async () => {
    const beacon = vi.fn(() => true);
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beacon, configurable: true, writable: true });
    const big = makeBigSession(BEACON_MAX_BYTES + 2000);
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await expect(sendSession(big, '/api/sessions', { win: window, background: true, fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toBe(true);
    expect(beacon).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBeFalsy();
  });

  it('sendSession 은 sendBeacon 이 false/미지원이면 fetch 로 폴백하고, keepalive 예외 시 keepalive 없이 재시도한다', async () => {
    const beacon = vi.fn(() => false);
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beacon, configurable: true, writable: true });
    const session = makeSession();
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await expect(sendSession(session, '/api/sessions', { win: window, background: true, fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toBe(true);
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // keepalive 전송이 예외 → keepalive 없이 재시도 성공
    const keepaliveCalls: boolean[] = [];
    const flaky = vi.fn(async (_url: string, init?: RequestInit) => {
      keepaliveCalls.push(Boolean(init?.keepalive));
      if (init?.keepalive) throw new TypeError('keepalive failed');
      return new Response('{}', { status: 200 });
    });
    await expect(sendSession(session, '/api/sessions', { win: {} as Window & typeof globalThis, fetchImpl: flaky as unknown as typeof fetch })).resolves.toBe(true);
    expect(keepaliveCalls).toEqual([true, false]);

    // HTTP 오류 응답은 재시도 없이 false
    const notOk = vi.fn(async () => new Response('nope', { status: 500 }));
    await expect(sendSession(session, '/api/sessions', { win: {} as Window & typeof globalThis, fetchImpl: notOk as unknown as typeof fetch })).resolves.toBe(false);
    expect(notOk).toHaveBeenCalledTimes(1);

    const throwing = vi.fn(async () => {
      throw new TypeError('offline');
    });
    await expect(sendSession(session, '/api/sessions', { win: {} as Window & typeof globalThis, fetchImpl: throwing as unknown as typeof fetch })).resolves.toBe(false);
  });

  it('보류 큐는 Private Mode/QuotaExceeded 에서도 예외 없이 안전하게 동작한다', () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    } as unknown as Storage;
    const session = makeSession();
    expect(enqueuePendingSession(session, '/api/sessions', { storage: throwingStorage })).toBe(false);
    expect(readPendingSessions({ storage: throwingStorage })).toEqual([]);
    expect(() => clearPendingSessions({ storage: throwingStorage })).not.toThrow();

    // 정상 storage: 최대 개수/용량 제한을 지키며 오래된 것부터 버린다
    const storage = window.localStorage;
    for (let i = 0; i < 12; i += 1) {
      expect(enqueuePendingSession(makeSession({ id: `s-${i}` }), '/api/sessions', { storage })).toBe(true);
    }
    const queued = readPendingSessions({ storage });
    expect(queued.length).toBeLessThanOrEqual(8);
    expect(queued.at(-1)?.session.id).toBe('s-11');
  });

  it('pagehide·visibilitychange(hidden) 시 보류 큐를 flush 하고 flushOnHide 옵션이면 현재 세션도 보낸다', async () => {
    const beacon = vi.fn(() => true);
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beacon, configurable: true, writable: true });
    enqueuePendingSession(makeSession({ id: 'queued-1' }), '/api/sessions', { storage: window.localStorage });
    expect(readPendingSessions()).toHaveLength(1);

    let now = 0;
    const recorder = createRecorder({
      appName: 'hide-flush',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      autoReport: { on: ['error'], endpoint: '/api/sessions', flushOnHide: true },
    });
    recorder.start();
    await flush();
    await flush();
    // start() 에서 이미 보류 큐가 flush 됐다
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(readPendingSessions()).toHaveLength(0);
    beacon.mockClear();

    now = 10;
    window.dispatchEvent(new Event('pagehide'));
    await flush();
    await flush();
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, body] = beacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe('/api/sessions');
    const parsed = JSON.parse(await body.text()) as { session: Session };
    expect(parsed.session.appName).toBe('hide-flush');

    // visibilitychange(hidden)
    beacon.mockClear();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    await flush();
    expect(beacon).toHaveBeenCalledTimes(1);
    recorder.stop();
  });

  it('flushPendingSessions 는 성공한 항목만 큐에서 제거한다', async () => {
    const storage = window.localStorage;
    enqueuePendingSession(makeSession({ id: 'q1' }), '/api/a', { storage });
    enqueuePendingSession(makeSession({ id: 'q2' }), '/api/b', { storage });
    const fetchImpl = vi.fn(async (url: string) => new Response('{}', { status: url === '/api/a' ? 200 : 500 }));
    const sent = await flushPendingSessions(undefined, { storage, fetchImpl: fetchImpl as unknown as typeof fetch, win: {} as Window & typeof globalThis, background: false });
    expect(sent).toBe(1);
    const remaining = readPendingSessions({ storage });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.session.id).toBe('q2');
  });
});
