import { diffSnapshots } from './state-diff.ts';
import {
  DEFAULT_AUTO_REPORT_COOLDOWN_MS,
  DEFAULT_AUTO_REPORT_TRIGGERS,
  enqueuePendingSession,
  flushPendingSessions,
  sendSession,
  type AutoReportOptions,
  type AutoReportTrigger,
} from './auto-report.ts';
import type {
  ConsoleLevel,
  NetworkEvent,
  Session,
  SessionEvent,
  StateEvent,
  UiSnapshot,
} from './types.ts';
import {
  REDACTED,
  formatConsoleArgs,
  isSensitiveInputElement,
  isSensitiveKey,
  maskSensitiveText,
  sanitizeBody,
  stripSensitiveQuery,
} from './masking.ts';

/**
 * ReplayLens 브라우저 리코더 SDK.
 *
 * 프레임워크에 의존하지 않는 단일 파일 수집기다. 페이지에 붙이면
 *   1) window.fetch / XMLHttpRequest 를 감싸 요청·응답·상태코드·소요시간을 기록
 *   2) console.error/warn 과 uncaught error / unhandledrejection 을 기록
 *   3) 클릭·입력(민감 필드는 [REDACTED] 로 자동 마스킹)을 캡처 단계에서 기록
 *   4) history API / popstate 로 SPA 라우트 이동을 기록
 *   5) captureState() 로 넘겨준 화면 스냅샷의 Diff 를 계산해 기록
 *
 * stop() 하면 원래의 fetch·XHR·console·이벤트 리스너를 모두 복원하고
 * Session(순수 JSON 직렬화 가능)을 돌려준다. 모든 내부 훅은 try/catch 로 감싸
 * 수집기 오류가 앱 동작을 깨지 않게 한다.
 */

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface RecorderOptions {
  appName: string;
  title?: string;
  scenario?: string;
  category?: string;
  tags?: string[];
  id?: string;
  /** 가상 네트워크(라이브 샌드박스 등). 없으면 원래 fetch 로 전달한다. */
  transport?: FetchLike;
  /** 클릭·입력 리스너를 붙일 DOM 범위 (기본: document) */
  root?: EventTarget;
  /** 기록용 앱 주소. 없으면 window.location.href */
  envUrl?: string;
  device?: string;
  captureNetwork?: boolean;
  captureConsole?: boolean;
  captureDom?: boolean;
  captureErrors?: boolean;
  captureRoutes?: boolean;
  /** false 면 console.error/warn 을 기록만 하고 실제 콘솔로 출력하지 않는다(샌드박스용) */
  mirrorConsole?: boolean;
  maxBodyLength?: number;
  /** 최근 N개 이벤트만 유지하는 링 버퍼 크기 (기본 200) */
  maxEvents?: number;
  /** 장애 신호(오류·5xx·401)가 터지는 순간 최근 이벤트를 자동 캡처·전송 */
  autoReport?: AutoReportOptions;
  clock?: () => number;
  win?: Window & typeof globalThis;
}

export interface RecorderHandle {
  start(): void;
  stop(): Session;
  isRecording(): boolean;
  snapshot(): Session;
  subscribe(listener: (session: Session) => void): () => void;
  captureState(snapshot: UiSnapshot): void;
  navigate(path: string): void;
  recordError(error: { kind: 'uncaught' | 'unhandledrejection'; message: string; stack?: string }): void;
  getEvent(id: string): SessionEvent | undefined;
}

const EMPTY_SNAPSHOT: UiSnapshot = { screen: '(초기화 전)', path: '/', fields: {}, flags: [] };

/** ReplayLens 스키마(sessionSchema)가 거부하지 않도록 SDK 산출물을 클램프하는 한도 */
export const MAX_SESSION_EVENTS = 2000;
export const MAX_TITLE_LENGTH = 240;
const MAX_ID_LENGTH = 160;
const MAX_APP_NAME_LENGTH = 120;
const MAX_CATEGORY_LENGTH = 60;
const MAX_SCENARIO_LENGTH = 600;
const MAX_SCREEN_LENGTH = 120;
const MAX_PATH_LENGTH = 300;

/** 응답 본문 비동기 수집을 건너뛸 최대 Content-Length */
const MAX_CAPTURED_RESPONSE_BYTES = 256 * 1024;

/** 기록할 요청 헤더 허용 목록 (소문자) — 나머지 헤더는 수집하지 않는다 */
const RECORDED_REQUEST_HEADERS = new Set([
  'accept',
  'accept-language',
  'authorization',
  'cache-control',
  'content-type',
  'idempotency-key',
  'x-api-key',
  'x-client-version',
  'x-csrf-token',
  'x-requested-with',
  'x-xsrf-token',
]);

function defaultClock(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

function clampText(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

function cloneJson<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (!Object.isFrozen(value)) Object.freeze(value);
  for (const child of Object.values(value as Record<string, unknown>)) {
    if (child && typeof child === 'object' && !Object.isFrozen(child)) deepFreeze(child);
  }
  return value;
}

function sanitizeSnapshot(snapshot: UiSnapshot): UiSnapshot {
  const screen = clampText(snapshot.screen || '(초기화 전)', MAX_SCREEN_LENGTH);
  const path = snapshot.path !== undefined ? clampText(String(snapshot.path), MAX_PATH_LENGTH) : undefined;
  const fields: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(snapshot.fields ?? {})) {
    if (count >= 200) break;
    count += 1;
    fields[clampText(String(key), MAX_SCREEN_LENGTH)] = clampText(String(value ?? ''), 2000);
  }
  const flags = (snapshot.flags ?? []).slice(0, 100).map((flag) => clampText(String(flag), MAX_PATH_LENGTH));
  return path !== undefined ? { screen, path, fields, flags } : { screen, fields, flags };
}

function buildTargetDescriptor(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const track = el.getAttribute('data-track');
  const trackPart = track ? `[data-track="${track}"]` : '';
  const name = el.getAttribute('name');
  const namePart = name ? `[name="${name}"]` : '';
  return `${tag}${id}${trackPart}${namePart}`;
}

function interactiveLabelOf(el: Element): string {
  const track = el.getAttribute('data-track')?.trim();
  if (track) return track.slice(0, 60);
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria.slice(0, 60);
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (text) return text.slice(0, 60);
  const value = el.getAttribute('value')?.trim();
  if (value) return value.slice(0, 60);
  return el.tagName.toLowerCase();
}

function inputLabelOf(el: HTMLElement): string {
  const explicit = el.getAttribute('aria-label') || el.getAttribute('data-label');
  if (explicit) return explicit;
  return el.getAttribute('placeholder') || (el as HTMLInputElement).name || el.id || el.tagName.toLowerCase();
}

function serializeFormData(form: FormData): string {
  try {
    const out: Record<string, string> = {};
    let count = 0;
    form.forEach((value, key) => {
      if (count >= 50) return;
      count += 1;
      if (isSensitiveKey(key)) {
        out[key] = REDACTED;
        return;
      }
      if (typeof File !== 'undefined' && value instanceof File) {
        out[key] = `[File name=${value.name} type=${value.type || 'unknown'} size=${value.size}]`;
        return;
      }
      if (typeof Blob !== 'undefined' && value instanceof Blob) {
        out[key] = `[Blob type=${value.type || 'unknown'} size=${value.size}]`;
        return;
      }
      out[key] = sanitizeBody(String(value), 500) ?? '';
    });
    return JSON.stringify(out);
  } catch {
    return '[form data]';
  }
}

/** 동기적으로 직렬화 가능한 요청 본문을 기록용으로 정리한다 */
function describeBodySync(body: BodyInit | Document | null | undefined, maxBodyLength: number): string | null {
  if (body === null || body === undefined) return null;
  try {
    if (typeof body === 'string') return sanitizeBody(body, maxBodyLength);
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      return sanitizeBody(body.toString(), maxBodyLength);
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) return serializeFormData(body);
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
      return `[Blob ${body.type || 'application/octet-stream'}, ${body.size} bytes]`;
    }
    if (typeof ArrayBuffer !== 'undefined' && body instanceof ArrayBuffer) {
      return `[binary body, ${body.byteLength} bytes]`;
    }
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(body)) {
      return `[binary body, ${(body as ArrayBufferView).byteLength} bytes]`;
    }
    if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return '[stream body]';
    return '[non-text body]';
  } catch {
    return '[non-text body]';
  }
}

function headerEntries(headers: HeadersInit | Headers | undefined | null): Array<[string, string]> {
  if (!headers) return [];
  try {
    if (Array.isArray(headers)) return headers.map(([key, value]) => [String(key), String(value)]);
    if (typeof (headers as Headers).forEach === 'function' && typeof (headers as Headers).get === 'function') {
      const out: Array<[string, string]> = [];
      (headers as Headers).forEach((value, key) => out.push([String(key), String(value)]));
      return out;
    }
    return Object.entries(headers as Record<string, string>).map(([key, value]) => [key, String(value)]);
  } catch {
    return [];
  }
}

function collectRecordedHeaders(input: RequestInfo | URL, init?: RequestInit): Record<string, string> | null {
  const merged = new Map<string, string>();
  try {
    if (typeof Request !== 'undefined' && input instanceof Request) {
      for (const [key, value] of headerEntries(input.headers)) merged.set(key.toLowerCase(), value);
    }
    for (const [key, value] of headerEntries(init?.headers)) merged.set(key.toLowerCase(), value);
  } catch {
    /* ignore */
  }
  const out: Record<string, string> = {};
  for (const [key, value] of merged) {
    if (!RECORDED_REQUEST_HEADERS.has(key)) continue;
    out[key] = isSensitiveKey(key) ? REDACTED : clampText(value, 200);
  }
  return Object.keys(out).length > 0 ? out : null;
}

function describeBrowser(win: Window & typeof globalThis): string {
  const ua = win.navigator?.userAgent ?? '';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return 'Safari';
  return 'Browser';
}

function isAbortLike(error: unknown, input: RequestInfo | URL, init?: RequestInit): boolean {
  if (error && typeof error === 'object') {
    const name = (error as { name?: string }).name;
    if (name === 'AbortError') return true;
  }
  try {
    const signal = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);
    if (signal?.aborted === true) return true;
  } catch {
    /* ignore */
  }
  return false;
}

function shouldSkipResponseBody(response: Response): boolean {
  try {
    if (!response || response.type === 'opaque' || response.type === 'opaqueredirect') return true;
    if (response.bodyUsed === true) return true;
    const headers = response.headers;
    if (headers && typeof headers.get === 'function') {
      const type = (headers.get('content-type') ?? '').toLowerCase();
      if (!type && headers.get('content-length') === null) return false;
      if (type.includes('text/event-stream') || type.includes('application/x-ndjson') || type.includes('multipart/x-mixed-replace')) return true;
      if (/^(video|audio|image)\//.test(type)) return true;
      if (/application\/(pdf|zip|octet-stream|wasm|font|x-protobuf)/.test(type)) return true;
      const length = headers.get('content-length');
      if (length !== null && Number(length) > MAX_CAPTURED_RESPONSE_BYTES) return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

interface XhrMeta {
  method: string;
  url: string;
  body: string | null;
  requestHeaders: Record<string, string>;
  aborted: boolean;
  activeEventId: string | null;
  startedAt: number;
}

type PatchedXhr = XMLHttpRequest & {
  __replayMeta?: XhrMeta;
  __replayListenersAttached?: boolean;
};

export function createSessionRecorder(options: RecorderOptions): RecorderHandle {
  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined);
  const clock = options.clock ?? defaultClock;
  const captureNetwork = options.captureNetwork !== false;
  const captureConsole = options.captureConsole === true || options.captureConsole === undefined;
  const captureDom = options.captureDom !== false;
  const captureErrors = options.captureErrors !== false;
  const captureRoutes = options.captureRoutes !== false;
  const mirrorConsole = options.mirrorConsole !== false;
  const maxBodyLength = options.maxBodyLength ?? 2000;
  const maxEvents = options.maxEvents ?? 200;
  const autoReport = options.autoReport;
  // on: [] 를 명시하면 자동 트리거를 모두 끈다
  const autoTriggers = new Set<AutoReportTrigger>(autoReport?.on ? autoReport.on : DEFAULT_AUTO_REPORT_TRIGGERS);
  const autoCooldownMs = autoReport?.cooldownMs ?? DEFAULT_AUTO_REPORT_COOLDOWN_MS;
  // 패치 전 원래 fetch 를 붙잡아 자동 전송이 세션 수집 경로를 다시 타지 않게 한다.
  const nativeFetch = win && typeof win.fetch === 'function' ? win.fetch.bind(win) : undefined;

  const events: SessionEvent[] = [];
  /** 링 버퍼에서 밀려난 진행 중 요청도 완료 시점에 요약 이벤트로 되살리기 위한 별도 추적 맵 */
  const inFlight = new Map<string, NetworkEvent>();
  const listeners = new Set<(session: Session) => void>();
  const restorers: Array<() => void> = [];
  const id = clampText(options.id ?? `live-${Date.now().toString(36)}`, MAX_ID_LENGTH);
  let started = false;
  let startPerf = 0;
  let startIso = new Date().toISOString();
  let seq = 0;
  let initialState: UiSnapshot | null = null;
  let previousSnapshot: UiSnapshot | null = null;
  let lastRoute: string | null = null;
  let lastAutoCaptureAt: number | null = null;

  const nextId = () => `ev-${String(++seq).padStart(3, '0')}`;
  const tNow = () => Math.round(Math.max(0, clock() - startPerf));

  function buildSession(): Session {
    const copiedEvents = events.slice(-MAX_SESSION_EVENTS).map((event) => cloneJson(event));
    const lastEventT = copiedEvents.reduce((max, event) => Math.max(max, event.t), 0);
    const elapsed = startPerf ? Math.round(Math.max(0, clock() - startPerf)) : 0;
    const durationMs = Math.max(elapsed, lastEventT);
    const browser = win ? describeBrowser(win) : 'Browser';
    const title = clampText(options.title ?? `${options.appName} 라이브 세션`, MAX_TITLE_LENGTH) || '라이브 세션';
    return {
      id,
      title,
      appName: clampText(options.appName || 'App', MAX_APP_NAME_LENGTH),
      category: clampText(options.category ?? '라이브 녹화', MAX_CATEGORY_LENGTH),
      tags: (options.tags ?? ['live-recording']).slice(0, 30).map((tag) => clampText(String(tag), 60)),
      scenario: clampText(options.scenario ?? '라이브 샌드박스에서 사용자가 직접 재현한 장애 세션입니다.', MAX_SCENARIO_LENGTH),
      startedAt: startIso,
      durationMs,
      env: {
        url: options.envUrl ?? (win ? win.location.href : 'https://app.local/'),
        browser: options.device ? `${options.device} · ${browser}` : browser,
        viewport: win ? `${win.innerWidth}×${win.innerHeight}` : undefined,
        source: 'live',
      },
      initialState: initialState ? cloneJson(initialState) : cloneJson(EMPTY_SNAPSHOT),
      events: copiedEvents,
    };
  }

  function notify(): void {
    if (listeners.size === 0) return;
    const session = buildSession();
    for (const listener of listeners) {
      try {
        listener(session);
      } catch {
        /* listener 오류는 무시 */
      }
    }
  }

  function pushEvent(event: SessionEvent): SessionEvent | null {
    // 링 버퍼: 평상시 메모리 폭주 없이 최근 maxEvents 개만 유지한다.
    if (maxEvents > 0 && events.length >= maxEvents) {
      events.splice(0, events.length - maxEvents + 1);
    }
    events.push(event);
    notify();
    return event;
  }

  function recordNetworkStart(event: NetworkEvent): void {
    inFlight.set(event.id, event);
    if (isStarted()) pushEvent(event);
  }

  /** 진행 중 요청을 버퍼/in-flight 맵 어디에 있든 갱신한다 (eviction 후에도 완료를 잃지 않는다) */
  function patchNetworkEvent(eventId: string, patch: Partial<NetworkEvent>): void {
    const tracked = inFlight.get(eventId);
    const inBuffer = events.find((event): event is NetworkEvent => event.id === eventId && event.type === 'network');
    if (!tracked && !inBuffer) return;
    if (tracked) Object.assign(tracked, patch);
    if (inBuffer && inBuffer !== tracked) Object.assign(inBuffer, patch);
    notify();
  }

  /** 요청 완료: in-flight 맵에서 꺼내고, 이미 버퍼에서 밀려났으면 완료 요약 이벤트로 재삽입 */
  function completeNetworkEvent(eventId: string, patch: Partial<NetworkEvent>): void {
    const tracked = inFlight.get(eventId) ?? null;
    inFlight.delete(eventId);
    const inBuffer = events.find((event): event is NetworkEvent => event.id === eventId && event.type === 'network');
    const target = tracked ?? inBuffer;
    if (!target) return;
    Object.assign(target, patch);
    if (inBuffer && inBuffer !== target) Object.assign(inBuffer, patch);
    if (!inBuffer) {
      if (!events.includes(target) && isStarted()) {
        pushEvent(target);
        return;
      }
    }
    notify();
  }

  function autoTriggerForStatus(status: number | null): AutoReportTrigger | null {
    if (status === null) return null;
    if (status >= 500 || status === 0) return '5xx';
    if (status === 401 || status === 403) return '401';
    return null;
  }

  function reportSendError(session: Session, endpoint: string, reason: string): void {
    try {
      autoReport?.onSendError?.({ session, endpoint, reason });
    } catch {
      /* ignore */
    }
    void reason;
    enqueuePendingSession(session, endpoint, { win });
  }

  function flushPending(endpoint: string): void {
    void flushPendingSessions(endpoint, { fetchImpl: nativeFetch, win, background: true });
  }

  function flushOnLifecycleHide(): void {
    const endpoint = autoReport?.endpoint;
    if (!endpoint) return;
    flushPending(endpoint);
    if (!started || autoReport?.flushOnHide !== true) return;
    try {
      const session = buildSession();
      void sendSession(session, endpoint, { fetchImpl: nativeFetch, win, background: true })
        .then((ok) => {
          if (!ok) reportSendError(session, endpoint, 'send_failed');
        })
        .catch(() => reportSendError(session, endpoint, 'send_failed'));
    } catch {
      /* ignore */
    }
  }

  function maybeAutoCapture(trigger: AutoReportTrigger): void {
    if (!autoReport || !started || !autoTriggers.has(trigger)) return;
    const now = clock();
    if (lastAutoCaptureAt !== null && now - lastAutoCaptureAt < autoCooldownMs) return;
    lastAutoCaptureAt = now;
    const base = buildSession();
    const captured: Session = { ...base, tags: [...new Set([...base.tags, 'auto-capture'])] };
    try {
      autoReport.onCapture?.(captured);
    } catch {
      /* onCapture 오류가 앱 동작을 깨지 않게 한다 */
    }
    const endpoint = autoReport.endpoint;
    if (endpoint) {
      void sendSession(captured, endpoint, { fetchImpl: nativeFetch, win, background: false })
        .then((ok) => {
          if (!ok) reportSendError(captured, endpoint, 'send_failed');
        })
        .catch(() => reportSendError(captured, endpoint, 'send_failed'));
    }
  }

  function mutateEvent(eventId: string, patch: Partial<SessionEvent>): void {
    const target = events.find((event) => event.id === eventId);
    if (!target) return;
    Object.assign(target, patch);
    notify();
  }

  function updateRecordedNetwork(eventId: string, patch: Partial<NetworkEvent>): void {
    const target = events.find((event): event is NetworkEvent => event.id === eventId && event.type === 'network');
    if (!target) return;
    Object.assign(target, patch);
    notify();
  }

  function isStarted(): boolean {
    return started;
  }

  // -------------------------------------------------------------------------
  // fetch
  // -------------------------------------------------------------------------
  function installFetchPatch(): void {
    if (!win || (typeof win.fetch !== 'function' && !options.transport)) return;
    const rawFetch = typeof win.fetch === 'function' ? win.fetch : undefined;
    const originalBound = rawFetch ? rawFetch.bind(win) : undefined;

    const patchedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      let rawUrl: string;
      let method: string;
      const isRequestInput = typeof Request !== 'undefined' && input instanceof Request;
      if (typeof input === 'string') {
        rawUrl = input;
        method = 'GET';
      } else if (typeof URL !== 'undefined' && input instanceof URL) {
        rawUrl = input.toString();
        method = 'GET';
      } else if (isRequestInput) {
        const request = input as Request;
        rawUrl = request.url;
        method = request.method || 'GET';
      } else {
        rawUrl = String(input);
        method = 'GET';
      }
      if (init?.method) method = init.method;
      method = method.toUpperCase();
      const url = stripSensitiveQuery(rawUrl);
      const event: NetworkEvent = {
        id: nextId(),
        t: tNow(),
        type: 'network',
        method,
        url,
        status: null,
        durationMs: null,
        requestBody: describeBodySync(init?.body, maxBodyLength),
        responseBody: null,
        requestHeaders: collectRecordedHeaders(input, init),
        error: null,
        transport: 'fetch',
      };
      if (isStarted()) recordNetworkStart(event);
      // Request 객체 본문은 비동기로 best-effort 추출한다 (앱 fetch 를 지연시키지 않는다)
      if (
        isRequestInput &&
        init?.body === undefined &&
        method !== 'GET' &&
        method !== 'HEAD' &&
        typeof (input as Request).clone === 'function'
      ) {
        try {
          const requestClone = (input as Request).clone();
          void requestClone
            .text()
            .then((text) => {
              if (!isStarted() || text === '') return;
              patchNetworkEvent(event.id, { requestBody: sanitizeBody(text, maxBodyLength) });
            })
            .catch(() => {
              /* ignore */
            });
        } catch {
          /* body already used 등 */
        }
      }
      const startedAt = clock();

      const caller: FetchLike = options.transport ?? originalBound ?? (() => Promise.reject(new Error('fetch_unavailable')));
      return Promise.resolve()
        .then(() => caller(input, init))
        .then((response) => {
          // 헤더 도착 즉시 상태코드·소요시간을 기록하고 Response 를 앱에 바로 돌려준다 (SSE·스트리밍 비블로킹)
          const durationMs = Math.round(Math.max(0, clock() - startedAt));
          const status = response ? response.status : 0;
          const opaque = response?.type === 'opaque' || response?.type === 'opaqueredirect';
          if (isStarted()) {
            completeNetworkEvent(event.id, { status, durationMs });
            if (!opaque) {
              const trigger = autoTriggerForStatus(status);
              if (trigger) maybeAutoCapture(trigger);
            }
          }
          // 본문 읽기는 비동기로 분리 (스트리밍·대용량·SSE 는 스킵)
          try {
            if (response && typeof response.clone === 'function' && !shouldSkipResponseBody(response)) {
              const clone = response.clone();
              void clone
                .text()
                .then((text) => {
                  if (!isStarted()) return;
                  updateRecordedNetwork(event.id, { responseBody: sanitizeBody(text, maxBodyLength) });
                })
                .catch(() => {
                  /* 본문을 읽지 못해도 상태코드·시간은 기록한다 */
                });
            }
          } catch {
            /* ignore */
          }
          return response;
        })
        .catch((error: unknown) => {
          const aborted = isAbortLike(error, input, init);
          if (isStarted()) {
            completeNetworkEvent(event.id, {
              status: 0,
              durationMs: Math.round(Math.max(0, clock() - startedAt)),
              error: aborted ? 'AbortError' : maskSensitiveText(errorMessageOf(error)),
            });
            if (!aborted) maybeAutoCapture('5xx');
          }
          throw error;
        });
    };

    try {
      win.fetch = patchedFetch as typeof win.fetch;
      restorers.push(() => {
        try {
          if (win.fetch !== patchedFetch) return;
          if (rawFetch) win.fetch = rawFetch;
          else Reflect.deleteProperty(win as unknown as Record<string, unknown>, 'fetch');
        } catch {
          /* ignore */
        }
      });
    } catch {
      /* fetch 를 덮어쓸 수 없는 환경은 건너뛴다 */
    }
  }

  // -------------------------------------------------------------------------
  // XMLHttpRequest
  // -------------------------------------------------------------------------
  function installXhrPatch(): void {
    if (!win || typeof win.XMLHttpRequest === 'undefined') return;
    const XHR = win.XMLHttpRequest;
    const proto = XHR.prototype as PatchedXhr;
    const originalOpen = proto.open;
    const originalSend = proto.send;
    const originalSetHeader = proto.setRequestHeader as typeof proto.setRequestHeader | undefined;

    proto.open = function patchedOpen(this: PatchedXhr, method: string, url: string | URL, ...rest: unknown[]) {
      try {
        this.__replayMeta = {
          method: String(method).toUpperCase(),
          url: stripSensitiveQuery(String(url)),
          body: null,
          requestHeaders: {},
          aborted: false,
          activeEventId: null,
          startedAt: 0,
        };
      } catch {
        /* ignore */
      }
      // @ts-expect-error XMLHttpRequest.open 시그니처 오버로드 전달
      return originalOpen.call(this, method, url, ...rest);
    };

    if (typeof originalSetHeader === 'function') {
      proto.setRequestHeader = function patchedSetRequestHeader(this: PatchedXhr, name: string, value: string) {
        try {
          const key = String(name).toLowerCase();
          const meta = this.__replayMeta;
          if (meta && RECORDED_REQUEST_HEADERS.has(key)) {
            meta.requestHeaders[key] = isSensitiveKey(key) ? REDACTED : clampText(String(value), 200);
          }
        } catch {
          /* ignore */
        }
        return originalSetHeader.call(this, name, value);
      };
    }

    const attachListeners = (xhr: PatchedXhr) => {
      if (xhr.__replayListenersAttached) return;
      xhr.__replayListenersAttached = true;
      try {
        xhr.addEventListener('abort', () => {
          try {
            if (xhr.__replayMeta) xhr.__replayMeta.aborted = true;
          } catch {
            /* ignore */
          }
        });
      } catch {
        /* ignore */
      }
      xhr.addEventListener('loadend', () => {
        try {
          const meta = xhr.__replayMeta;
          const eventId = meta?.activeEventId;
          if (!meta || !eventId) return;
          meta.activeEventId = null;
          if (!isStarted()) return; // stop() 이후 늦게 도착한 loadend 는 이미 반환된 세션을 바꾸지 않는다
          let responseBody: string | null = null;
          try {
            const responseType = xhr.responseType;
            if (responseType === '' || responseType === 'text') {
              responseBody = sanitizeBody(xhr.responseText, maxBodyLength);
            } else if (responseType === 'json') {
              try {
                responseBody = xhr.response === null || xhr.response === undefined ? null : sanitizeBody(JSON.stringify(xhr.response), maxBodyLength);
              } catch {
                responseBody = null;
              }
            } else if (responseType === 'blob') {
              const blob = xhr.response as Blob | null;
              responseBody = blob ? `[Blob ${blob.type || 'application/octet-stream'}, ${blob.size} bytes]` : null;
            } else if (responseType === 'arraybuffer') {
              const buffer = xhr.response as ArrayBuffer | null;
              responseBody = buffer ? `[ArrayBuffer ${buffer.byteLength} bytes]` : null;
            }
          } catch {
            /* responseText 접근이 throw 하는 responseType 도 여기서 안전하게 무시 */
          }
          const aborted = meta.aborted;
          const status = xhr.status;
          completeNetworkEvent(eventId, {
            status,
            durationMs: Math.round(Math.max(0, clock() - meta.startedAt)),
            responseBody,
            error: aborted ? 'aborted' : status === 0 ? 'network_error' : null,
          });
          if (!aborted) {
            const trigger = autoTriggerForStatus(status);
            if (trigger) maybeAutoCapture(trigger);
          }
        } catch {
          /* ignore */
        }
      });
    };

    proto.send = function patchedSend(this: PatchedXhr, body?: Document | XMLHttpRequestBodyInit | null) {
      try {
        const meta = this.__replayMeta;
        if (meta && isStarted()) {
          meta.aborted = false;
          const headers = Object.keys(meta.requestHeaders).length > 0 ? { ...meta.requestHeaders } : null;
          const event: NetworkEvent = {
            id: nextId(),
            t: tNow(),
            type: 'network',
            method: meta.method,
            url: meta.url,
            status: null,
            durationMs: null,
            requestBody: describeBodySync(body, maxBodyLength),
            responseBody: null,
            requestHeaders: headers,
            error: null,
            transport: 'xhr',
          };
          recordNetworkStart(event);
          meta.activeEventId = event.id;
          meta.startedAt = clock();
          attachListeners(this);
        }
      } catch {
        /* ignore */
      }
      return originalSend.call(this, body ?? null);
    };

    restorers.push(() => {
      try {
        proto.open = originalOpen;
        proto.send = originalSend;
        if (originalSetHeader === undefined) {
          try {
            Reflect.deleteProperty(proto as unknown as Record<string, unknown>, 'setRequestHeader');
          } catch {
            /* ignore */
          }
        } else {
          proto.setRequestHeader = originalSetHeader;
        }
      } catch {
        /* ignore */
      }
    });
  }

  // -------------------------------------------------------------------------
  // console
  // -------------------------------------------------------------------------
  function installConsolePatch(): void {
    if (!win || !win.console) return;
    const consoleObj = win.console;
    const levels: ConsoleLevel[] = ['error', 'warn'];
    for (const level of levels) {
      const raw = consoleObj[level];
      if (typeof raw !== 'function') continue;
      const patched = (...args: unknown[]) => {
        try {
          if (isStarted()) {
            const message = formatConsoleArgs(args);
            pushEvent({ id: nextId(), t: tNow(), type: 'console', level, message });
            if (level === 'error' && /^(Uncaught|Unhandled)/.test(message)) maybeAutoCapture('error');
          }
        } catch {
          /* ignore */
        }
        if (mirrorConsole) {
          try {
            raw.apply(consoleObj, args);
          } catch {
            /* ignore */
          }
        }
      };
      try {
        consoleObj[level] = patched as typeof consoleObj[typeof level];
        restorers.push(() => {
          consoleObj[level] = raw;
        });
      } catch {
        /* ignore */
      }
    }
  }

  // -------------------------------------------------------------------------
  // DOM (click / input)
  // -------------------------------------------------------------------------
  function installDomPatch(): void {
    if (!win) return;
    const root: EventTarget = options.root ?? win.document;

    const onClick = (event: Event) => {
      try {
        if (!isStarted()) return;
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== 'function') return;
        const interactive =
          target.closest('[data-track], button, a, [role="button"], input[type="submit"], input[type="button"], input[type="checkbox"], select') ??
          null;
        if (!interactive) return;
        pushEvent({
          id: nextId(),
          t: tNow(),
          type: 'click',
          label: interactiveLabelOf(interactive),
          target: buildTargetDescriptor(interactive),
        });
      } catch {
        /* ignore */
      }
    };

    const onInput = (event: Event) => {
      try {
        if (!isStarted()) return;
        const el = event.target as HTMLElement | null;
        if (!el || typeof el.tagName !== 'string') return;
        const tag = el.tagName.toLowerCase();
        if (!['input', 'textarea', 'select'].includes(tag)) return;
        const inputEl = el as HTMLInputElement;
        const type = (inputEl.getAttribute('type') ?? 'text').toLowerCase();
        if (['button', 'submit', 'reset', 'file', 'hidden'].includes(type)) return;

        const sensitive = isSensitiveInputElement({
          type,
          name: inputEl.name,
          id: inputEl.id,
          autocomplete: inputEl.getAttribute('autocomplete'),
          getAttribute: (name: string) => inputEl.getAttribute(name),
        });
        const label = inputLabelOf(el);
        const field = inputEl.name || inputEl.id || label;
        let value: string;
        if (type === 'checkbox' || type === 'radio') {
          value = inputEl.checked ? 'checked' : 'unchecked';
        } else {
          value = sensitive ? REDACTED : maskSensitiveText(inputEl.value).slice(0, 500);
        }
        const t = tNow();
        const last = events[events.length - 1];
        if (last && last.type === 'input' && last.field === field && t - last.t < 800) {
          // 같은 필드에 연속 입력(타이핑)은 마지막 값으로 합쳐 타임라인을 깔끔하게 유지
          mutateEvent(last.id, { value, sensitive });
          return;
        }
        pushEvent({ id: nextId(), t, type: 'input', field, label, value, sensitive });
      } catch {
        /* ignore */
      }
    };

    try {
      root.addEventListener('click', onClick, true);
      root.addEventListener('input', onInput, true);
      root.addEventListener('change', onInput, true);
      restorers.push(() => {
        root.removeEventListener('click', onClick, true);
        root.removeEventListener('input', onInput, true);
        root.removeEventListener('change', onInput, true);
      });
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------------
  // routes (history API)
  // -------------------------------------------------------------------------
  function installRoutePatch(): void {
    if (!win || !win.history) return;
    try {
      const history = win.history;
      const origPush = history.pushState;
      const origReplace = history.replaceState;

      const currentRoutePath = () => `${win.location.pathname}${win.location.search}${win.location.hash}`;
      const recordCurrent = () => {
        try {
          if (!isStarted()) return;
          const nextPath = currentRoutePath();
          if (nextPath !== lastRoute) {
            lastRoute = nextPath;
            pushEvent({ id: nextId(), t: tNow(), type: 'route', path: nextPath });
          }
        } catch {
          /* ignore */
        }
      };

      const patchedPushState = function patchedPushState(this: History, data: unknown, unused: string, url?: string | URL | null) {
        const result = origPush.call(this, data, unused, url ?? null);
        recordCurrent();
        return result;
      };
      const patchedReplaceState = function patchedReplaceState(
        this: History,
        data: unknown,
        unused: string,
        url?: string | URL | null,
      ) {
        const result = origReplace.call(this, data, unused, url ?? null);
        recordCurrent();
        return result;
      };
      history.pushState = patchedPushState as History['pushState'];
      history.replaceState = patchedReplaceState as History['replaceState'];

      const onPop = () => recordCurrent();
      win.addEventListener('popstate', onPop);
      win.addEventListener('hashchange', onPop);
      restorers.push(() => {
        try {
          // 다른 라이브러리가 그 뒤에 감쌌다면 그 래퍼를 지우지 않는다 (identity 체크)
          if (history.pushState === patchedPushState) history.pushState = origPush;
        } catch {
          /* ignore */
        }
        try {
          if (history.replaceState === patchedReplaceState) history.replaceState = origReplace;
        } catch {
          /* ignore */
        }
        try {
          win.removeEventListener('popstate', onPop);
          win.removeEventListener('hashchange', onPop);
        } catch {
          /* ignore */
        }
      });
    } catch {
      /* 라우터 패치를 걸 수 없는 환경은 건너뛴다 */
    }
  }

  // -------------------------------------------------------------------------
  // uncaught errors / unhandled rejections
  // -------------------------------------------------------------------------
  function installErrorPatch(): void {
    if (!win) return;
    const onError = (event: Event) => {
      try {
        if (!isStarted()) return;
        const errEvent = event as ErrorEvent;
        const rawStack = errEvent.error instanceof Error ? errEvent.error.stack : undefined;
        const rawMessage = errEvent.message || (errEvent.error ? errorMessageOf(errEvent.error) : 'Unknown error');
        pushEvent({
          id: nextId(),
          t: tNow(),
          type: 'error',
          kind: 'uncaught',
          message: maskSensitiveText(rawMessage),
          stack: rawStack ? maskSensitiveText(rawStack) : undefined,
        });
        maybeAutoCapture('error');
      } catch {
        /* ignore */
      }
    };
    const onRejection = (event: Event) => {
      try {
        if (!isStarted()) return;
        const rejection = event as PromiseRejectionEvent;
        const reason = rejection.reason;
        const rawMessage = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
        pushEvent({
          id: nextId(),
          t: tNow(),
          type: 'error',
          kind: 'unhandledrejection',
          message: maskSensitiveText(rawMessage),
          stack: reason instanceof Error && reason.stack ? maskSensitiveText(reason.stack) : undefined,
        });
        maybeAutoCapture('error');
      } catch {
        /* ignore */
      }
    };
    try {
      win.addEventListener('error', onError);
      win.addEventListener('unhandledrejection', onRejection);
      restorers.push(() => {
        win.removeEventListener('error', onError);
        win.removeEventListener('unhandledrejection', onRejection);
      });
    } catch {
      /* ignore */
    }
  }

  return {
    start() {
      if (started) return;
      // 재시작 시 이전 세션의 타임라인·상태가 섞이지 않도록 내부 상태를 완전히 초기화한다
      events.length = 0;
      inFlight.clear();
      seq = 0;
      initialState = null;
      previousSnapshot = null;
      lastRoute = null;
      lastAutoCaptureAt = null;
      started = true;
      startPerf = clock();
      startIso = new Date().toISOString();
      if (captureNetwork) {
        installFetchPatch();
        installXhrPatch();
      }
      if (captureConsole) installConsolePatch();
      if (captureDom) installDomPatch();
      if (captureRoutes) installRoutePatch();
      if (captureErrors) installErrorPatch();

      const endpoint = autoReport?.endpoint;
      if (endpoint && win) {
        const onOnline = () => flushPending(endpoint);
        const onPageHide = () => flushOnLifecycleHide();
        const onVisibility = () => {
          try {
            if (win.document?.visibilityState === 'hidden') flushOnLifecycleHide();
          } catch {
            /* ignore */
          }
        };
        try {
          win.addEventListener('online', onOnline);
          win.addEventListener('pagehide', onPageHide);
          win.document?.addEventListener('visibilitychange', onVisibility);
          restorers.push(() => {
            try {
              win.removeEventListener('online', onOnline);
              win.removeEventListener('pagehide', onPageHide);
              win.document?.removeEventListener('visibilitychange', onVisibility);
            } catch {
              /* ignore */
            }
          });
        } catch {
          /* ignore */
        }
        // 이전에 실패해 보류 큐에 쌓인 세션을 재시작 시 자동 flush
        flushPending(endpoint);
      }
    },

    stop(): Session {
      if (started) {
        started = false;
        for (const restore of restorers.reverse()) {
          try {
            restore();
          } catch {
            /* ignore */
          }
        }
        restorers.length = 0;
      }
      // 종료 시점에 아직 진행 중이던 요청은 중단으로 표시
      const now = Math.round(Math.max(0, clock() - startPerf));
      for (const event of events) {
        if (event.type === 'network' && event.status === null) {
          event.status = 0;
          event.durationMs = event.durationMs ?? Math.max(0, now - event.t);
          event.error = event.error ?? 'interrupted_at_stop';
        }
      }
      for (const net of inFlight.values()) {
        if (net.status === null) {
          net.status = 0;
          net.durationMs = net.durationMs ?? Math.max(0, now - net.t);
          net.error = net.error ?? 'interrupted_at_stop';
        }
      }
      inFlight.clear();
      // 호출자는 이후 수집기 내부 변이와 무관한 동결된 스냅샷을 받는다
      return deepFreeze(buildSession());
    },

    isRecording() {
      return started;
    },

    snapshot(): Session {
      return buildSession();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    captureState(snapshot: UiSnapshot) {
      if (!started) return;
      try {
        const sanitized = sanitizeSnapshot(snapshot);
        if (!initialState) {
          initialState = sanitized;
          previousSnapshot = sanitized;
          const event: StateEvent = { id: nextId(), t: tNow(), type: 'state', snapshot: cloneJson(sanitized), diff: [] };
          pushEvent(event);
          return;
        }
        const previous = previousSnapshot ?? initialState;
        if (JSON.stringify(sanitized) === JSON.stringify(previous)) return;
        const diff = diffSnapshots(previous, sanitized);
        previousSnapshot = sanitized;
        pushEvent({ id: nextId(), t: tNow(), type: 'state', snapshot: cloneJson(sanitized), diff });
      } catch {
        /* ignore */
      }
    },

    navigate(path: string) {
      if (!started) return;
      try {
        const nextPath = clampText(String(path), MAX_PATH_LENGTH);
        if (nextPath === lastRoute) return;
        lastRoute = nextPath;
        pushEvent({ id: nextId(), t: tNow(), type: 'route', path: nextPath });
      } catch {
        /* ignore */
      }
    },

    recordError(error) {
      if (!started) return;
      pushEvent({
        id: nextId(),
        t: tNow(),
        type: 'error',
        kind: error.kind,
        message: maskSensitiveText(error.message),
        stack: error.stack ? maskSensitiveText(error.stack) : undefined,
      });
      maybeAutoCapture('error');
    },

    getEvent(eventId: string) {
      const tracked = inFlight.get(eventId);
      if (tracked) return tracked;
      return events.find((event) => event.id === eventId);
    },
  };
}

/** 이전 이름 호환용 별칭. 새 코드에서는 createSessionRecorder 를 사용하세요. */
export const createRecorder = createSessionRecorder;
