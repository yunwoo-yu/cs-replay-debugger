import { afterEach, describe, expect, it } from 'vitest';
import { createRecorder } from '../src/recorder.ts';
import type { NetworkEvent, SessionEvent } from '../src/types.ts';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('recorder SDK', () => {
  const originalFetch = window.fetch;
  const originalConsoleError = console.error;
  const originalConsoleWarn = console.warn;
  const originalXhr = window.XMLHttpRequest;

  afterEach(() => {
    window.fetch = originalFetch;
    console.error = originalConsoleError;
    console.warn = originalConsoleWarn;
    window.XMLHttpRequest = originalXhr;
    document.body.innerHTML = '';
  });

  it('fetch 요청·응답을 기록하고 민감정보를 마스킹한다', async () => {
    let now = 1000;
    const recorder = createRecorder({
      appName: '테스트 앱',
      transport: async () => {
        now += 120;
        return new Response(
          JSON.stringify({ orderId: 'DN-1', status: 'CREATED', accessToken: 'secret-token', user: { name: '김윤우', password: 'pw' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
      root: document,
      clock: () => now,
      mirrorConsole: false,
      win: window,
    });
    recorder.start();

    const response = await window.fetch('https://api.test/v1/orders?token=abc123&page=2', {
      method: 'POST',
      body: JSON.stringify({ amount: 100000, password: 'hunter2', refreshToken: 'r-1' }),
    });
    expect(response.status).toBe(200);
    // 원본 응답 본문을 소비하지 않는다
    await expect(response.json()).resolves.toMatchObject({ orderId: 'DN-1' });

    const session = recorder.stop();
    const network = session.events.find((e): e is NetworkEvent => e.type === 'network');
    expect(network).toBeDefined();
    expect(network?.method).toBe('POST');
    expect(network?.status).toBe(200);
    expect(network?.durationMs).toBe(120);
    expect(network?.url).toContain('token=%5BREDACTED%5D');
    expect(network?.url).toContain('page=2');
    expect(network?.requestBody).toContain('"amount":100000');
    expect(network?.requestBody).toContain('"password":"[REDACTED]"');
    expect(network?.requestBody).toContain('"refreshToken":"[REDACTED]"');
    expect(network?.responseBody).toContain('"accessToken":"[REDACTED]"');
    expect(network?.responseBody).toContain('"name":"김윤우"');
    expect(network?.responseBody).toContain('"password":"[REDACTED]"');
  });

  it('네트워크 오류를 status 0 과 함께 기록한다', async () => {
    const recorder = createRecorder({
      appName: '테스트 앱',
      transport: async () => {
        throw new TypeError('Failed to fetch');
      },
      root: document,
      clock: () => 500,
      win: window,
    });
    recorder.start();
    await expect(window.fetch('https://api.test/fail')).rejects.toThrow('Failed to fetch');
    const session = recorder.stop();
    const network = session.events.find((e): e is NetworkEvent => e.type === 'network');
    expect(network?.status).toBe(0);
    expect(network?.error).toContain('TypeError: Failed to fetch');
  });

  it('클릭·입력을 기록하고 비밀번호 필드는 [REDACTED]로 마스킹한다', () => {
    let now = 100;
    const recorder = createRecorder({
      appName: '테스트 앱',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureRoutes: false,
      captureErrors: false,
      win: window,
    });
    recorder.start();

    document.body.innerHTML = `
      <div id="app">
        <button data-track="결제하기"><span>결제</span></button>
        <input name="amount" aria-label="결제 금액" />
        <input name="password" type="password" aria-label="비밀번호" />
        <select name="region" aria-label="배송지"><option value="seoul">서울</option></select>
      </div>`;
    const amount = document.querySelector('input[name="amount"]') as HTMLInputElement;

    now += 20;
    (document.querySelector('[data-track="결제하기"] span') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));

    now += 30;
    amount.value = '100000';
    amount.dispatchEvent(new Event('input', { bubbles: true }));
    // 같은 필드에 연속 입력하면 마지막 값으로 합친다
    now += 50;
    amount.value = '200000';
    amount.dispatchEvent(new Event('input', { bubbles: true }));

    now += 30;
    const password = document.querySelector('input[name="password"]') as HTMLInputElement;
    password.value = 'hunter2';
    password.dispatchEvent(new Event('input', { bubbles: true }));

    now += 30;
    const region = document.querySelector('select[name="region"]') as HTMLSelectElement;
    region.value = 'seoul';
    region.dispatchEvent(new Event('change', { bubbles: true }));

    const events = recorder.stop().events;
    const click = events.find((e) => e.type === 'click');
    expect(click).toMatchObject({ type: 'click', label: '결제하기', t: 20 });

    const inputs = events.filter((e) => e.type === 'input');
    expect(inputs).toHaveLength(3);
    expect(inputs[0]).toMatchObject({ field: 'amount', label: '결제 금액', value: '200000', sensitive: false });
    expect(inputs[1]).toMatchObject({ field: 'password', value: '[REDACTED]', sensitive: true });
    expect(inputs[2]).toMatchObject({ field: 'region', label: '배송지', value: 'seoul', sensitive: false });
  });

  it('console.error/warn 과 uncaught error·unhandledrejection 을 기록한다', () => {
    let now = 0;
    const recorder = createRecorder({
      appName: '테스트 앱',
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
    console.error('[checkout] 확인 요청 실패', { status: 401 });
    now = 20;
    console.warn('재시도합니다');

    now = 30;
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom!', error: new Error('boom!') }));

    now = 40;
    const rejection = new Event('unhandledrejection') as Event & { reason?: unknown };
    rejection.reason = new TypeError("Cannot read properties of undefined (reading 'orderId')");
    window.dispatchEvent(rejection);

    const events: SessionEvent[] = recorder.stop().events;
    const consoleEvents = events.filter((e) => e.type === 'console');
    expect(consoleEvents).toHaveLength(2);
    expect(consoleEvents[0]).toMatchObject({ level: 'error', message: '[checkout] 확인 요청 실패 {"status":401}', t: 10 });
    expect(consoleEvents[1]).toMatchObject({ level: 'warn', message: '재시도합니다' });

    const errorEvents = events.filter((e) => e.type === 'error');
    expect(errorEvents).toHaveLength(2);
    expect(errorEvents[0]).toMatchObject({ kind: 'uncaught', message: 'boom!' });
    expect(errorEvents[1]).toMatchObject({ kind: 'unhandledrejection' });
    expect((errorEvents[1] as { message: string }).message).toContain('Cannot read properties of undefined');
  });

  it('state 스냅샷의 Diff 와 route 를 기록한다', () => {
    let now = 0;
    const recorder = createRecorder({
      appName: '테스트 앱',
      root: document,
      clock: () => now,
      captureNetwork: false,
      captureConsole: false,
      captureDom: false,
      captureErrors: false,
      win: window,
    });
    recorder.start();

    recorder.captureState({ screen: '입력', path: '/form', fields: { 금액: '0원', 상태: '입력 중' }, flags: [] });
    now = 50;
    recorder.captureState({ screen: '입력', path: '/form', fields: { 금액: '100,000원', 상태: '입력 중' }, flags: [] });
    now = 60;
    // 동일 스냅샷은 무시
    recorder.captureState({ screen: '입력', path: '/form', fields: { 금액: '100,000원', 상태: '입력 중' }, flags: [] });
    now = 100;
    recorder.navigate('/pay/external');
    recorder.navigate('/pay/external');

    const session = recorder.stop();
    expect(session.initialState.screen).toBe('입력');
    const stateEvents = session.events.filter((e) => e.type === 'state');
    expect(stateEvents).toHaveLength(2);
    expect(stateEvents[0].diff).toEqual([]);
    expect(stateEvents[1].diff).toEqual([
      { path: 'fields.금액', label: '금액', before: '0원', after: '100,000원', kind: 'changed' },
    ]);
    const routes = session.events.filter((e) => e.type === 'route');
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({ path: '/pay/external', t: 100 });
    expect(session.durationMs).toBeGreaterThanOrEqual(100);
  });

  it('stop() 하면 fetch·console·XHR 를 원상 복구한다', () => {
    const recorder = createRecorder({ appName: '테스트 앱', root: document, captureNetwork: true, mirrorConsole: false, win: window });
    recorder.start();
    expect(window.fetch).not.toBe(originalFetch);
    expect(console.error).not.toBe(originalConsoleError);
    recorder.stop();
    expect(window.fetch).toBe(originalFetch);
    expect(console.error).toBe(originalConsoleError);
    expect(console.warn).toBe(originalConsoleWarn);
  });

  it('XMLHttpRequest 요청도 기록한다', async () => {
    class FakeXhr extends EventTarget {
      static lastUrl = '';
      status = 200;
      responseType = '';
      responseText = '{"ok":true,"token":"xhr-secret"}';
      open(_method: string, url: string) {
        FakeXhr.lastUrl = url;
      }
      send() {
        setTimeout(() => this.dispatchEvent(new Event('loadend')), 0);
      }
    }
    window.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;

    let now = 0;
    const recorder = createRecorder({
      appName: '테스트 앱',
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
    xhr.open('GET', '/api/legacy?token=secret');
    xhr.send();
    now = 42;
    await flush();

    const network = recorder.stop().events.find((e): e is NetworkEvent => e.type === 'network');
    expect(network?.method).toBe('GET');
    expect(network?.transport).toBe('xhr');
    expect(network?.url).toBe('http://localhost/api/legacy?token=%5BREDACTED%5D');
    expect(network?.status).toBe(200);
    expect(network?.responseBody).toBe('{"ok":true,"token":"[REDACTED]"}');
    expect(network?.durationMs).toBe(42);
  });

  it('구독자는 새 이벤트가 쌓일 때마다 최신 스냅샷을 받는다', async () => {
    const recorder = createRecorder({
      appName: '테스트 앱',
      transport: async () => new Response('{"ok":true}', { status: 201 }),
      root: document,
      mirrorConsole: false,
      win: window,
    });
    const seen: number[] = [];
    const unsubscribe = recorder.subscribe((session) => seen.push(session.events.length));
    recorder.start();
    await window.fetch('https://api.test/x');
    unsubscribe();
    recorder.stop();
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.at(-1)).toBe(1);
  });
});
