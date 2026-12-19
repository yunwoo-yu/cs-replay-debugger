import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRecorder } from '../src/recorder.ts';
import { sendSession } from '../src/auto-report.ts';
import type { NetworkEvent, Session } from '../src/types.ts';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('recorder SDK — 링 버퍼·자동 캡처·자동 전송', () => {
  const originalBeacon = (window.navigator as Navigator & { sendBeacon?: unknown }).sendBeacon;

  afterEach(() => {
    if (originalBeacon === undefined) {
      Reflect.deleteProperty(window.navigator as unknown as Record<string, unknown>, 'sendBeacon');
    } else {
      Object.defineProperty(window.navigator, 'sendBeacon', { value: originalBeacon, configurable: true, writable: true });
    }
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

  it('autoReport.endpoint 가 있으면 sendBeacon 으로 캡처 세션을 자동 전송한다', async () => {
    let now = 0;
    const beacon = vi.fn(() => true);
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beacon, configurable: true, writable: true });
    const captured: Session[] = [];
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
      },
      transport: async () => new Response('{"error":"PG_INTERNAL_ERROR"}', { status: 503 }),
    });
    recorder.start();
    now = 120;
    await window.fetch('https://app.test/api/payments/confirm', { method: 'POST', body: '{"amount":39000}' });
    await flush();

    expect(captured).toHaveLength(1);
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, body] = beacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe('/api/sessions');
    const parsed = JSON.parse(await body.text()) as { format: string; session: Session };
    expect(parsed.format).toBe('cs-replay-session');
    expect(parsed.session.tags).toContain('auto-capture');
    expect(parsed.session.events.some((event) => event.type === 'network' && event.status === 503)).toBe(true);
    recorder.stop();
  });

  it('sendSession 은 sendBeacon 이 없으면 fetch keepalive 로 전송하고 실패를 boolean 으로 돌려준다', async () => {
    const session = {
      id: 'sess-1',
      title: 't',
      appName: '앱',
      category: 'c',
      tags: [],
      scenario: '',
      startedAt: '2026-12-20T00:00:00.000Z',
      durationMs: 0,
      env: { url: 'https://app.test', source: 'live' as const },
      initialState: { screen: 's', fields: {}, flags: [] },
      events: [],
    };
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await expect(sendSession(session, 'https://app.test/api/sessions', { fetchImpl: fetchImpl as unknown as typeof fetch, win: {} as Window & typeof globalThis })).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://app.test/api/sessions');
    expect(init).toMatchObject({ method: 'POST', keepalive: true });
    expect(String(init.body)).toContain('"id": "sess-1"');

    const failing = vi.fn(async () => {
      throw new TypeError('offline');
    });
    await expect(sendSession(session, '/api/sessions', { fetchImpl: failing as unknown as typeof fetch, win: {} as Window & typeof globalThis })).resolves.toBe(false);

    const notOk = vi.fn(async () => new Response('nope', { status: 500 }));
    await expect(sendSession(session, '/api/sessions', { fetchImpl: notOk as unknown as typeof fetch, win: {} as Window & typeof globalThis })).resolves.toBe(false);
  });
});
