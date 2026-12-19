import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRecorder } from '../src/recorder.ts';
import type { NetworkEvent, Session } from '../src/types.ts';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('recorder SDK — 수집 안정성·스트리밍·무결성', () => {
  const originalFetch = window.fetch;
  const originalHistoryPush = window.history.pushState;
  const originalHistoryReplace = window.history.replaceState;

  afterEach(() => {
    window.fetch = originalFetch;
    window.history.pushState = originalHistoryPush;
    window.history.replaceState = originalHistoryReplace;
    document.body.innerHTML = '';
  });

  it('H-2: 스트리밍 응답은 헤더 도착 즉시 반환·기록하고 본문은 비동기로 읽는다 (SSE 대기 없음)', async () => {
    let now = 0;
    const holder: { close?: () => void } = {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        holder.close = () => {
          controller.enqueue(new TextEncoder().encode('{"status":"PAID","password":"hunter2"}'));
          controller.close();
        };
      },
    });
    const recorder = createRecorder({
      appName: 'stream-test',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      transport: async () => {
        now += 50;
        return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    recorder.start();
    const response = await window.fetch('https://api.test/stream');
    // 본문 스트림은 아직 열려 있는데도 fetch 가 즉시 resolve 되고 헤더 시점 기준으로 기록된다
    expect(response.status).toBe(200);
    let net = recorder.snapshot().events.find((e): e is NetworkEvent => e.type === 'network');
    expect(net?.status).toBe(200);
    expect(net?.durationMs).toBe(50);

    // 본문이 도착하면(비동기) 마스킹된 responseBody 가 뒤늦게 채워진다
    now = 900;
    holder.close?.();
    await flush();
    await flush();
    net = recorder.snapshot().events.find((e): e is NetworkEvent => e.type === 'network');
    expect(net?.durationMs).toBe(50);
    expect(net?.responseBody).toContain('"status":"PAID"');
    expect(net?.responseBody).toContain('"password":"[REDACTED]"');
    recorder.stop();
  });

  it('H-2: SSE(text/event-stream) 응답은 본문을 읽지 않고 즉시 반환한다', async () => {
    let now = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: hello\n\n'));
        // close 하지 않아도 fetch 가 끝나야 한다
      },
    });
    const recorder = createRecorder({
      appName: 'sse-test',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      transport: async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    });
    recorder.start();
    const response = await window.fetch('https://api.test/events');
    await flush();
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const session = recorder.stop();
    const net = session.events.find((e): e is NetworkEvent => e.type === 'network');
    expect(net?.status).toBe(200);
    expect(net?.responseBody).toBeNull();
  });

  it('M-1: fetch(new Request(...)) 의 URL·메서드·본문·주요 헤더(마스킹)를 기록한다', async () => {
    const recorder = createRecorder({
      appName: 'request-test',
      root: document,
      clock: () => 100,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      transport: async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    recorder.start();
    const request = new Request('https://api.test/v1/orders?token=abc123&page=2', {
      method: 'POST',
      body: JSON.stringify({ amount: 1000, password: 'secret' }),
      headers: { Authorization: 'Bearer SECRET-TOKEN', 'Content-Type': 'application/json', 'X-Debug': 'not-recorded' },
    });
    await window.fetch(request);
    await flush();
    await flush();
    const session = recorder.stop();
    const net = session.events.find((e): e is NetworkEvent => e.type === 'network');
    expect(net?.method).toBe('POST');
    expect(net?.url).toBe('https://api.test/v1/orders?token=%5BREDACTED%5D&page=2');
    expect(net?.requestBody).toContain('"amount":1000');
    expect(net?.requestBody).toContain('"password":"[REDACTED]"');
    expect(net?.requestHeaders).toMatchObject({ authorization: '[REDACTED]', 'content-type': 'application/json' });
    expect(net?.requestHeaders?.['x-debug']).toBeUndefined();
  });

  it('M-1: FormData 본문은 키/파일 메타만 안전하게 직렬화하고 민감 키를 마스킹한다', async () => {
    const recorder = createRecorder({
      appName: 'form-test',
      root: document,
      clock: () => 10,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      transport: async () => new Response('{"ok":true}', { status: 200 }),
    });
    recorder.start();
    const form = new FormData();
    form.append('amount', '1000');
    form.append('password', 'hunter2');
    form.append('receipt', new File(['abc'], 'receipt.pdf', { type: 'application/pdf' }));
    await window.fetch('https://api.test/upload', { method: 'POST', body: form });
    const session = recorder.stop();
    const net = session.events.find((e): e is NetworkEvent => e.type === 'network');
    expect(net?.requestBody).toContain('"amount":"1000"');
    expect(net?.requestBody).toContain('"password":"[REDACTED]"');
    expect(net?.requestBody).toContain('receipt.pdf');
    expect(net?.requestBody).toContain('application/pdf');
    expect(net?.requestBody).toContain('size=3');
    expect(net?.requestBody).not.toContain('hunter2');
  });

  it('M-1/L-7: XHR responseType=json 에서도 responseText 접근 없이 본문을 기록하고 재사용 시 리스너가 중복되지 않는다', async () => {
    class FakeXhr extends EventTarget {
      status = 0;
      responseType = 'json';
      response: unknown = null;
      headers: Record<string, string> = {};
      get responseText(): string {
        if (this.responseType !== '' && this.responseType !== 'text') {
          throw new DOMException("The 'responseText' getter is not available.", 'InvalidStateError');
        }
        return '';
      }
      open() {}
      setRequestHeader(name: string, value: string) {
        this.headers[name.toLowerCase()] = value;
      }
      send() {
        setTimeout(() => {
          this.status = 200;
          this.response = { ok: true, token: 'json-secret' };
          this.dispatchEvent(new Event('loadend'));
        }, 0);
      }
    }
    window.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
    let now = 0;
    const recorder = createRecorder({
      appName: 'xhr-test',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
    });
    recorder.start();
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/x?token=secret');
    xhr.setRequestHeader('Authorization', 'Bearer XHR-SECRET');
    xhr.setRequestHeader('X-Custom', 'ignored');
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send('{"password":"pw"}');
    now = 25;
    await new Promise((resolve) => setTimeout(resolve, 10));

    // 같은 XHR 인스턴스 재사용
    xhr.open('GET', '/api/y');
    xhr.send();
    now = 60;
    await new Promise((resolve) => setTimeout(resolve, 10));

    const session = recorder.stop();
    const networks = session.events.filter((e): e is NetworkEvent => e.type === 'network');
    expect(networks).toHaveLength(2);
    expect(networks[0]).toMatchObject({ method: 'POST', url: '/api/x?token=%5BREDACTED%5D', status: 200, durationMs: 25 });
    expect(networks[0]?.requestBody).toContain('"password":"[REDACTED]"');
    expect(networks[0]?.requestHeaders).toMatchObject({ authorization: '[REDACTED]', 'content-type': 'application/json' });
    expect(networks[0]?.requestHeaders?.['x-custom']).toBeUndefined();
    expect(networks[0]?.responseBody).toContain('"token":"[REDACTED]"');
    expect(networks[1]).toMatchObject({ method: 'GET', status: 200, durationMs: 35 });
  });

  it('M-2: 링 버퍼에서 밀려난 진행 중 요청도 응답이 오면 완료 이벤트로 기록한다', async () => {
    let now = 0;
    const gate = deferred<Response>();
    const recorder = createRecorder({
      appName: 'inflight-test',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      maxEvents: 2,
      transport: () => gate.promise,
    });
    recorder.start();
    const fetchPromise = window.fetch('https://api.test/orders');
    now = 10;
    recorder.captureState({ screen: 'a', fields: {}, flags: [] });
    now = 20;
    recorder.captureState({ screen: 'b', fields: {}, flags: [] });
    // 시작 이벤트(ev-001)는 이제 버퍼에서 밀려났다
    now = 30;
    gate.resolve(new Response('{"ok":true}', { status: 500 }));
    await fetchPromise;
    await flush();
    const session = recorder.stop();
    const network = session.events.find((e): e is NetworkEvent => e.type === 'network');
    expect(network).toBeDefined();
    expect(network?.id).toBe('ev-001');
    expect(network?.status).toBe(500);
    expect(network?.durationMs).toBe(30);
    expect(session.events.length).toBeLessThanOrEqual(2);
  });

  it('M-3: stop() 은 동결된 스냅샷을 반환하고 이후 늦게 도착한 XHR loadend 는 세션을 바꾸지 않는다', async () => {
    class LateXhr extends EventTarget {
      status = 0;
      responseType = '';
      responseText = '';
      open() {}
      send() {
        setTimeout(() => {
          this.status = 200;
          this.responseText = '{"late":true}';
          this.dispatchEvent(new Event('loadend'));
        }, 40);
      }
    }
    window.XMLHttpRequest = LateXhr as unknown as typeof XMLHttpRequest;
    let now = 0;
    const recorder = createRecorder({
      appName: 'late-xhr',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
    });
    recorder.start();
    const xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/slow');
    xhr.send();
    now = 11;
    const session = recorder.stop();
    const net = session.events.find((e): e is NetworkEvent => e.type === 'network');
    expect(net).toMatchObject({ status: 0, durationMs: 11, error: 'interrupted_at_stop' });
    expect(Object.isFrozen(session)).toBe(true);
    expect(Object.isFrozen(session.events)).toBe(true);
    expect(Object.isFrozen(net)).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 70));
    const still = session.events.find((e): e is NetworkEvent => e.type === 'network');
    expect(still).toMatchObject({ status: 0, durationMs: 11, error: 'interrupted_at_stop' });
    expect(still?.responseBody).toBeNull();
  });

  it('M-4: start() 재시작 시 타임라인·상태·route 가 완전히 초기화된다', () => {
    let now = 0;
    const recorder = createRecorder({
      appName: 'restart-test',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureErrors: false,
      win: window,
    });
    recorder.start();
    recorder.captureState({ screen: 'A', fields: { step: '1' }, flags: [] });
    now = 4000;
    recorder.captureState({ screen: 'B', fields: { step: '2' }, flags: [] });
    recorder.stop();

    recorder.start();
    recorder.captureState({ screen: 'C', fields: { step: '3' }, flags: [] });
    now = 4500;
    recorder.captureState({ screen: 'D', fields: { step: '4' }, flags: [] });
    const session = recorder.stop();
    expect(session.initialState.screen).toBe('C');
    expect(session.events.map((e) => e.t)).toEqual([0, 500]);
    expect(session.durationMs).toBe(500);
    expect(session.events.some((e) => e.type === 'state' && e.snapshot.screen === 'A')).toBe(false);
  });

  it('M-5: history 패치 복원은 identity 를 확인하고 hash 경로도 기록한다', () => {
    let now = 0;
    const recorder = createRecorder({
      appName: 'route-test',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureErrors: false,
      win: window,
    });
    const original = window.history.pushState;
    recorder.start();
    expect(window.history.pushState).not.toBe(original);
    now = 10;
    window.history.pushState({}, '', '#/orders');
    now = 20;
    window.history.replaceState({}, '', '/cart?q=1#/pay');
    const routes = recorder.snapshot().events.filter((e) => e.type === 'route').map((e) => (e.type === 'route' ? e.path : ''));
    expect(routes.some((path) => path.includes('#/orders'))).toBe(true);
    expect(routes.some((path) => path.includes('/cart?q=1#/pay'))).toBe(true);

    // 다른 라이브러리가 뒤에 감싼 경우 그 래퍼를 덮어쓰지 않는다
    const otherLib = function otherLib(this: History, ...args: Parameters<History['pushState']>) {
      return original.apply(this, args);
    } as History['pushState'];
    window.history.pushState = otherLib;
    recorder.stop();
    expect(window.history.pushState).toBe(otherLib);
    window.history.pushState = original;
  });

  it('M-6: AbortError·signal.aborted·opaque 응답은 5xx 자동 캡처를 트리거하지 않는다', async () => {
    let now = 0;
    const captures: Session[] = [];
    let mode: 'abort' | 'signal' | 'opaque' = 'abort';
    const recorder = createRecorder({
      appName: 'abort-test',
      root: document,
      clock: () => now,
      captureConsole: false,
      captureDom: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
      autoReport: { on: ['5xx'], cooldownMs: 0, onCapture: (session) => captures.push(session) },
      transport: async (_input, init) => {
        if (mode === 'abort') {
          const error = new Error('The operation was aborted.');
          error.name = 'AbortError';
          throw error;
        }
        if (mode === 'signal') {
          throw new TypeError(`aborted: ${String(init?.signal?.aborted)}`);
        }
        return {
          status: 0,
          type: 'opaque',
          headers: new Headers(),
          bodyUsed: false,
          clone: () => ({ text: async () => '' }),
        } as unknown as Response;
      },
    });
    recorder.start();

    await expect(window.fetch('https://api.test/a')).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    mode = 'signal';
    now = 10;
    await expect(window.fetch('https://api.test/b', { signal: controller.signal })).rejects.toThrow();
    mode = 'opaque';
    now = 20;
    const response = await window.fetch('https://api.test/c');
    await flush();
    expect(response.type).toBe('opaque');

    expect(captures).toHaveLength(0);
    const session = recorder.stop();
    const networks = session.events.filter((e): e is NetworkEvent => e.type === 'network');
    expect(networks).toHaveLength(3);
    expect(networks[0]).toMatchObject({ status: 0, error: 'AbortError' });
    expect(networks[2]).toMatchObject({ status: 0 });
  });

  it('L-1: buildSession 은 title 240자·appName·events 2000개 상한으로 클램프한다', () => {
    let now = 0;
    const recorder = createRecorder({
      appName: 'a'.repeat(300),
      title: 't'.repeat(400),
      scenario: 's'.repeat(900),
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureErrors: false,
      win: window,
      maxEvents: 2500,
    });
    recorder.start();
    for (let index = 0; index < 2100; index += 1) {
      now += 1;
      recorder.navigate(`/p/${index}`);
    }
    recorder.captureState({ screen: 'x'.repeat(200), path: '/' + 'y'.repeat(400), fields: {}, flags: [] });
    const session = recorder.stop();
    expect(session.title.length).toBeLessThanOrEqual(240);
    expect(session.appName.length).toBeLessThanOrEqual(120);
    expect(session.scenario.length).toBeLessThanOrEqual(600);
    expect(session.events.length).toBe(2000);
    const state = [...session.events].reverse().find((e) => e.type === 'state');
    if (state?.type === 'state') {
      expect(state.snapshot.screen.length).toBeLessThanOrEqual(120);
      expect((state.snapshot.path ?? '').length).toBeLessThanOrEqual(300);
    }
  });

  it('H-1: 콘솔 문자열·에러 메시지/스택·recordError 에서도 민감 토큰을 마스킹한다', () => {
    let now = 0;
    const recorder = createRecorder({
      appName: 'mask-console',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureDom: false,
      captureRoutes: false,
      mirrorConsole: false,
      win: window,
    });
    recorder.start();
    now = 10;
    console.error('GET /api/me?token=SECRET failed Authorization: Bearer eyJabc.def.ghi');
    now = 20;
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'Failed with password=hunter2',
        error: new Error('boom token=TOPVALUE'),
      }),
    );
    now = 30;
    recorder.recordError({
      kind: 'unhandledrejection',
      message: 'GET /api/x?access_token=SECRET failed',
      stack: 'Error: at fetch (Authorization: Bearer ZZZZ)',
    });
    const session = recorder.stop();
    const consoleEvent = session.events.find((e) => e.type === 'console');
    expect(consoleEvent?.type === 'console' ? consoleEvent.message : '').not.toContain('SECRET');
    expect(consoleEvent?.type === 'console' ? consoleEvent.message : '').toContain('[REDACTED]');
    expect(consoleEvent?.type === 'console' ? consoleEvent.message : '').not.toContain('eyJabc');
    const errors = session.events.filter((e) => e.type === 'error');
    expect(errors).toHaveLength(2);
    for (const error of errors) {
      if (error.type !== 'error') continue;
      expect(error.message).not.toMatch(/hunter2|TOPVALUE|SECRET/);
      expect(error.stack ?? '').not.toContain('ZZZZ');
    }
    vi.restoreAllMocks();
  });
});
