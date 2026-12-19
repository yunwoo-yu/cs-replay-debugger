import { diffSnapshots } from './state-diff.ts';
import {
  DEFAULT_AUTO_REPORT_COOLDOWN_MS,
  DEFAULT_AUTO_REPORT_TRIGGERS,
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

function defaultClock(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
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

function extractRequestBody(init: RequestInit | undefined): string | null {
  if (!init || init.body === undefined || init.body === null) return null;
  if (typeof init.body === 'string') return sanitizeBody(init.body);
  if (typeof URLSearchParams !== 'undefined' && init.body instanceof URLSearchParams) {
    return sanitizeBody(init.body.toString());
  }
  return '[non-text body]';
}

function describeBrowser(win: Window & typeof globalThis): string {
  const ua = win.navigator?.userAgent ?? '';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return 'Safari';
  return 'Browser';
}

interface XhrMeta {
  method: string;
  url: string;
  body: string | null;
}

type PatchedXhr = XMLHttpRequest & { __replayMeta?: XhrMeta; __replayEventId?: string };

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
  const autoTriggers = new Set<AutoReportTrigger>(
    autoReport?.on && autoReport.on.length > 0 ? autoReport.on : DEFAULT_AUTO_REPORT_TRIGGERS,
  );
  const autoCooldownMs = autoReport?.cooldownMs ?? DEFAULT_AUTO_REPORT_COOLDOWN_MS;
  // 패치 전 원래 fetch 를 붙잡아 자동 전송이 세션 수집 경로를 다시 타지 않게 한다.
  const nativeFetch = win && typeof win.fetch === 'function' ? win.fetch.bind(win) : undefined;

  const events: SessionEvent[] = [];
  const listeners = new Set<(session: Session) => void>();
  const restorers: Array<() => void> = [];
  const id = options.id ?? `live-${Date.now().toString(36)}`;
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
    const lastEventT = events.reduce((max, event) => Math.max(max, event.t), 0);
    const elapsed = startPerf ? Math.round(Math.max(0, clock() - startPerf)) : 0;
    const durationMs = Math.max(elapsed, lastEventT);
    const browser = win ? describeBrowser(win) : 'Browser';
    return {
      id,
      title: options.title ?? `${options.appName} 라이브 세션`,
      appName: options.appName,
      category: options.category ?? '라이브 녹화',
      tags: options.tags ?? ['live-recording'],
      scenario: options.scenario ?? '라이브 샌드박스에서 사용자가 직접 재현한 장애 세션입니다.',
      startedAt: startIso,
      durationMs,
      env: {
        url: options.envUrl ?? (win ? win.location.href : 'https://app.local/'),
        browser: options.device ? `${options.device} · ${browser}` : browser,
        viewport: win ? `${win.innerWidth}×${win.innerHeight}` : undefined,
        source: 'live',
      },
      initialState: initialState ?? EMPTY_SNAPSHOT,
      events: events.slice(),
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

  function autoTriggerForStatus(status: number | null): AutoReportTrigger | null {
    if (status === null) return null;
    if (status >= 500 || status === 0) return '5xx';
    if (status === 401 || status === 403) return '401';
    return null;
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
    if (autoReport.endpoint) {
      void sendSession(captured, autoReport.endpoint, { fetchImpl: nativeFetch, win });
    }
  }

  function mutateEvent(eventId: string, patch: Partial<SessionEvent>): void {
    const target = events.find((event) => event.id === eventId);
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
      const method = (
        init?.method ?? (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
      ).toUpperCase();
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : typeof Request !== 'undefined' && input instanceof Request
              ? input.url
              : String(input);
      const url = stripSensitiveQuery(rawUrl);
      const event: NetworkEvent = {
        id: nextId(),
        t: tNow(),
        type: 'network',
        method,
        url,
        status: null,
        durationMs: null,
        requestBody: extractRequestBody(init),
        responseBody: null,
        error: null,
        transport: 'fetch',
      };
      if (isStarted()) pushEvent(event);
      const startedAt = clock();

      const caller: FetchLike = options.transport ?? originalBound ?? (() => Promise.reject(new Error('fetch_unavailable')));
      return Promise.resolve()
        .then(() => caller(input, init))
        .then(async (response) => {
          let responseBody: string | null = null;
          try {
            if (response && typeof response.clone === 'function') {
              const text = await response.clone().text();
              responseBody = sanitizeBody(text, maxBodyLength);
            }
          } catch {
            /* 본문을 읽지 못해도 상태코드·시간은 기록한다 */
          }
          if (isStarted()) {
            mutateEvent(event.id, {
              status: response.status,
              durationMs: Math.round(Math.max(0, clock() - startedAt)),
              responseBody,
            });
            const trigger = autoTriggerForStatus(response.status);
            if (trigger) maybeAutoCapture(trigger);
          }
          return response;
        })
        .catch((error: unknown) => {
          if (isStarted()) {
            mutateEvent(event.id, {
              status: 0,
              durationMs: Math.round(Math.max(0, clock() - startedAt)),
              error: errorMessageOf(error),
            });
            maybeAutoCapture('5xx');
          }
          throw error;
        });
    };

    try {
      win.fetch = patchedFetch as typeof win.fetch;
      restorers.push(() => {
        if (rawFetch) win.fetch = rawFetch;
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

    proto.open = function patchedOpen(this: PatchedXhr, method: string, url: string | URL, ...rest: unknown[]) {
      try {
        this.__replayMeta = { method: String(method).toUpperCase(), url: stripSensitiveQuery(String(url)), body: null };
      } catch {
        /* ignore */
      }
      // @ts-expect-error XMLHttpRequest.open 시그니처 오버로드 전달
      return originalOpen.call(this, method, url, ...rest);
    };

    proto.send = function patchedSend(this: PatchedXhr, body?: Document | XMLHttpRequestBodyInit | null) {
      try {
        const meta = this.__replayMeta;
        if (meta && isStarted()) {
          const event: NetworkEvent = {
            id: nextId(),
            t: tNow(),
            type: 'network',
            method: meta.method,
            url: meta.url,
            status: null,
            durationMs: null,
            requestBody: typeof body === 'string' ? sanitizeBody(body) : null,
            responseBody: null,
            error: null,
            transport: 'xhr',
          };
          pushEvent(event);
          const startedAt = clock();
          this.addEventListener('loadend', () => {
            let responseBody: string | null = null;
            try {
              if (this.responseType === '' || this.responseType === 'text') {
                responseBody = sanitizeBody(this.responseText, maxBodyLength);
              }
            } catch {
              /* ignore */
            }
            mutateEvent(event.id, {
              status: this.status,
              durationMs: Math.round(Math.max(0, clock() - startedAt)),
              responseBody,
              error: this.status === 0 ? 'network_error' : null,
            });
            const trigger = autoTriggerForStatus(this.status);
            if (trigger) maybeAutoCapture(trigger);
          });
        }
      } catch {
        /* ignore */
      }
      return originalSend.call(this, body ?? null);
    };

    restorers.push(() => {
      proto.open = originalOpen;
      proto.send = originalSend;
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
          value = sensitive ? REDACTED : inputEl.value;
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
    const history = win.history;
    const origPush = history.pushState;
    const origReplace = history.replaceState;

    const recordCurrent = () => {
      try {
        if (!isStarted()) return;
        const nextPath = win.location.pathname + win.location.search;
        if (nextPath !== lastRoute) {
          lastRoute = nextPath;
          pushEvent({ id: nextId(), t: tNow(), type: 'route', path: nextPath });
        }
      } catch {
        /* ignore */
      }
    };

    history.pushState = function patchedPushState(this: History, data: unknown, unused: string, url?: string | URL | null) {
      const result = origPush.call(this, data, unused, url ?? null);
      recordCurrent();
      return result;
    };
    history.replaceState = function patchedReplaceState(this: History, data: unknown, unused: string, url?: string | URL | null) {
      const result = origReplace.call(this, data, unused, url ?? null);
      recordCurrent();
      return result;
    };
    const onPop = () => {
      try {
        const nextPath = win.location.pathname + win.location.search;
        if (isStarted() && nextPath !== lastRoute) {
          lastRoute = nextPath;
          pushEvent({ id: nextId(), t: tNow(), type: 'route', path: nextPath });
        }
      } catch {
        /* ignore */
      }
    };
    win.addEventListener('popstate', onPop);
    win.addEventListener('hashchange', onPop);
    restorers.push(() => {
      history.pushState = origPush;
      history.replaceState = origReplace;
      win.removeEventListener('popstate', onPop);
      win.removeEventListener('hashchange', onPop);
    });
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
        const stack = errEvent.error instanceof Error ? errEvent.error.stack : undefined;
        pushEvent({
          id: nextId(),
          t: tNow(),
          type: 'error',
          kind: 'uncaught',
          message: errEvent.message || (errEvent.error ? errorMessageOf(errEvent.error) : 'Unknown error'),
          stack,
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
        pushEvent({
          id: nextId(),
          t: tNow(),
          type: 'error',
          kind: 'unhandledrejection',
          message: reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason),
          stack: reason instanceof Error ? reason.stack : undefined,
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
      return buildSession();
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
        if (!initialState) {
          initialState = snapshot;
          previousSnapshot = snapshot;
          const event: StateEvent = { id: nextId(), t: tNow(), type: 'state', snapshot, diff: [] };
          pushEvent(event);
          return;
        }
        if (JSON.stringify(snapshot) === JSON.stringify(previousSnapshot)) return;
        const diff = diffSnapshots(previousSnapshot, snapshot);
        previousSnapshot = snapshot;
        pushEvent({ id: nextId(), t: tNow(), type: 'state', snapshot, diff });
      } catch {
        /* ignore */
      }
    },

    navigate(path: string) {
      if (!started) return;
      try {
        if (path === lastRoute) return;
        lastRoute = path;
        pushEvent({ id: nextId(), t: tNow(), type: 'route', path });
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
        message: error.message,
        stack: error.stack,
      });
      maybeAutoCapture('error');
    },

    getEvent(eventId: string) {
      return events.find((event) => event.id === eventId);
    },
  };
}

/** 이전 이름 호환용 별칭. 새 코드에서는 createSessionRecorder 를 사용하세요. */
export const createRecorder = createSessionRecorder;
