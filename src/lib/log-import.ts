import { diffSnapshots } from './state-diff.ts';
import { sessionExportSchema, sessionSchema } from './types.ts';
import type { Session, SessionEvent, UiSnapshot } from './types.ts';

/**
 * 외부 JSON 로그 임포트.
 *
 * 1) ReplayLens 세션 내보내기({ format: 'cs-replay-session', session }) → 그대로 복원
 * 2) Session 스키마와 동일한 객체 → 그대로 복원
 * 3) 일반 서비스 로그 배열([{ timestamp, level, message, method, url, status, durationMs }]) → 최선 노력 변환
 *    - 접근 로그(method+url)는 network 이벤트로, error/warn 은 console 이벤트로 옮긴다.
 */

export type ImportResult =
  | { ok: true; session: Session; kind: 'native' | 'generic'; summary: string }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // 10자리면 초 단위 epoch, 13자리면 ms 로 간주
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string') {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && /^\d+(\.\d+)?$/.test(value.trim())) {
      return numeric < 1e11 ? Math.round(numeric * 1000) : Math.round(numeric);
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function pickFirst(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function toSessionFromLogs(records: unknown[], label: string): Session | null {
  type EventDraft = { [K in SessionEvent['type']]: Omit<Extract<SessionEvent, { type: K }>, 'id'> }[SessionEvent['type']];
  interface Draft {
    abs: number;
    order: number;
    event: EventDraft;
  }
  const drafts: Draft[] = [];
  let skipped = 0;

  records.forEach((raw, index) => {
    if (!isRecord(raw)) {
      skipped += 1;
      return;
    }
    const abs = parseTimestamp(pickFirst(raw, ['timestamp', 'ts', 'time', 'at', 'datetime', 'date']));
    if (abs === null) {
      skipped += 1;
      return;
    }
    const level = String(pickFirst(raw, ['level', 'severity', 'logLevel']) ?? '').toLowerCase();
    const method = pickFirst(raw, ['method', 'httpMethod']);
    const url = pickFirst(raw, ['url', 'path', 'uri', 'endpoint']);
    const status = pickFirst(raw, ['status', 'statusCode', 'httpStatus']);
    const duration = pickFirst(raw, ['durationMs', 'duration', 'latency', 'elapsedMs', 'responseTime']);

    if (typeof method === 'string' && typeof url === 'string') {
      const statusNumber = typeof status === 'number' ? status : status !== undefined ? Number(status) : NaN;
      drafts.push({
        abs,
        order: index,
        event: {
          t: 0,
          type: 'network',
          method: method.toUpperCase(),
          url,
          status: Number.isFinite(statusNumber) ? statusNumber : null,
          durationMs: typeof duration === 'number' ? duration : null,
          requestBody: typeof raw.requestBody === 'string' ? raw.requestBody : null,
          responseBody: typeof raw.responseBody === 'string' ? raw.responseBody : null,
          error: typeof raw.error === 'string' ? raw.error : null,
          transport: 'fetch',
        },
      });
      return;
    }

    const message = String(pickFirst(raw, ['message', 'msg', 'event', 'text']) ?? JSON.stringify(raw));
    if (level === 'error' || level === 'fatal' || level === 'critical') {
      if (/uncaught|unhandled/i.test(message)) {
        drafts.push({ abs, order: index, event: { t: 0, type: 'error', kind: 'unhandledrejection', message } });
      } else {
        drafts.push({ abs, order: index, event: { t: 0, type: 'console', level: 'error', message } });
      }
    } else if (level === 'warn' || level === 'warning') {
      drafts.push({ abs, order: index, event: { t: 0, type: 'console', level: 'warn', message } });
    } else {
      skipped += 1;
    }
  });

  if (drafts.length === 0) return null;

  const minAbs = Math.min(...drafts.map((d) => d.abs));
  const maxAbs = Math.max(...drafts.map((d) => d.abs));
  const events: SessionEvent[] = drafts
    .sort((a, b) => a.abs - b.abs || a.order - b.order)
    .map((draft, index) => ({ ...draft.event, id: `log-${String(index + 1).padStart(3, '0')}`, t: Math.max(0, draft.abs - minAbs) }) as SessionEvent);

  const paths = new Set<string>();
  let errorCount = 0;
  let networkCount = 0;
  for (const event of events) {
    if (event.type === 'network') {
      networkCount += 1;
      paths.add(event.method);
    }
    if (event.type === 'console' && event.level === 'error') errorCount += 1;
    if (event.type === 'error') errorCount += 1;
  }

  const initialState: UiSnapshot = {
    screen: '외부 로그',
    path: '/',
    fields: {
      출처: label,
      '수집 구간': `${(minAbs && new Date(minAbs).toISOString().slice(0, 19).replace('T', ' ')) || '—'}`,
      '로그 항목': `${events.length}건 (네트워크 ${networkCount} · 오류 ${errorCount})`,
    },
    flags: [],
  };
  const startSnapshot: UiSnapshot = {
    ...initialState,
    fields: { ...initialState.fields, '임포트 상태': '외부 로그를 타임라인으로 변환했습니다' },
  };

  const stateEvent: SessionEvent = {
    id: 'log-state-1',
    t: 0,
    type: 'state',
    snapshot: startSnapshot,
    diff: diffSnapshots(null, startSnapshot),
  };

  const draftSession: Session = {
    id: `imported-log-${Date.now().toString(36)}`,
    title: `외부 로그 — ${label}`,
    appName: '외부 서비스 로그',
    category: '로그 임포트',
    tags: ['imported', 'external-log'],
    scenario: `업로드한 외부 로그 파일(${label})을 타임라인으로 변환했습니다. 변환 ${events.length}건, 제외 ${skipped}건.`,
    startedAt: minAbs ? new Date(minAbs).toISOString() : new Date().toISOString(),
    durationMs: maxAbs - minAbs,
    env: { url: '/', source: 'imported' },
    initialState,
    events: [stateEvent, ...events],
  };

  const parsed = sessionSchema.safeParse(draftSession);
  return parsed.success ? parsed.data : null;
}

export function importSessionFromJson(text: string, fileName = 'uploaded.json'): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'JSON 파일을 해석할 수 없습니다. 형식이 올바른지 확인해 주세요.' };
  }

  // 1) 네이티브 내보내기 포맷
  const wrapped = sessionExportSchema.safeParse(data);
  if (wrapped.success) {
    return {
      ok: true,
      session: wrapped.data.session,
      kind: 'native',
      summary: `ReplayLens 세션 "${wrapped.data.session.title}"을(를) 불러왔습니다 (이벤트 ${wrapped.data.session.events.length}개).`,
    };
  }

  // 2) Session 객체 직접
  const direct = sessionSchema.safeParse(data);
  if (direct.success) {
    return {
      ok: true,
      session: direct.data,
      kind: 'native',
      summary: `세션 "${direct.data.title}"을(를) 불러왔습니다 (이벤트 ${direct.data.events.length}개).`,
    };
  }

  // 3) 일반 로그 배열 / { logs: [...] } / { events: [...] }
  let records: unknown[] | null = null;
  if (Array.isArray(data)) records = data;
  else if (isRecord(data)) {
    const candidate = data.logs ?? data.events ?? data.records ?? data.items;
    if (Array.isArray(candidate)) records = candidate;
  }
  if (records) {
    const session = toSessionFromLogs(records, fileName);
    if (session) {
      const summary = `외부 로그 ${records.length}건을 세션으로 변환했습니다 (${session.events.length - 1}개 이벤트).`;
      return { ok: true, session, kind: 'generic', summary };
    }
    return {
      ok: false,
      error: '로그 배열에서 timestamp 와 level(또는 method+url)을 가진 항목을 찾지 못했습니다.',
    };
  }

  if (isRecord(data) && data.format === 'cs-replay-session') {
    const issues = wrapped.error?.issues?.[0];
    return { ok: false, error: `세션 파일 형식이 스키마와 맞지 않습니다${issues ? ` (${issues.path.join('.')}: ${issues.message})` : ''}.` };
  }

  return {
    ok: false,
    error: 'ReplayLens 세션 파일이나 일반 JSON 로그 배열([{timestamp, level, message}, ...])이 아닙니다.',
  };
}
