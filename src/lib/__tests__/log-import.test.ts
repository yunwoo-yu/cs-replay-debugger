import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importSessionFromJson } from '../log-import.ts';
import { buildSessionExport } from '../diagnosis-format.ts';
import { detectFindings } from '../detector.ts';
import { prerecordedSessions } from '../../data/sessions.ts';
import { sessionSchema } from '../types.ts';

const sampleLogPath = resolve(__dirname, '../../../public/samples/generic-service-log.json');
const sampleLogText = readFileSync(sampleLogPath, 'utf8');

describe('외부 JSON 로그 임포트', () => {
  it('ReplayLens 세션 내보내기 파일을 그대로 복원한다 (round-trip)', () => {
    const source = prerecordedSessions[0];
    if (!source) throw new Error('missing session');
    const wrapper = JSON.stringify(buildSessionExport(source, '2026-12-20T00:00:00.000Z'));
    const result = importSessionFromJson(wrapper, 'session.json');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.kind).toBe('native');
    expect(result.session.id).toBe(source.id);
    expect(result.session.events).toEqual(source.events);
    expect(result.summary).toContain(source.title);
  });

  it('Session 객체가 그대로 들어 있어도 받는다', () => {
    const result = importSessionFromJson(JSON.stringify(prerecordedSessions[1]), 'raw.json');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.kind).toBe('native');
  });

  it('일반 서비스 로그 배열을 세션으로 변환한다', () => {
    const result = importSessionFromJson(sampleLogText, 'order-api.log.json');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.kind).toBe('generic');
    expect(sessionSchema.safeParse(result.session).success).toBe(true);
    expect(result.session.env.source).toBe('imported');
    expect(result.session.title).toContain('order-api.log.json');

    const networks = result.session.events.filter((event) => event.type === 'network');
    const consoles = result.session.events.filter((event) => event.type === 'console');
    const errors = result.session.events.filter((event) => event.type === 'error');
    expect(networks.length).toBe(6);
    expect(consoles.length).toBeGreaterThanOrEqual(2);
    expect(errors.length).toBeGreaterThanOrEqual(2);
    // 상태코드·본문·소요시간이 보존된다
    const firstNetwork = networks.find((event) => event.type === 'network' && event.method === 'POST');
    expect(firstNetwork).toMatchObject({ status: 410, durationMs: 310 });
    expect(firstNetwork && firstNetwork.type === 'network' ? firstNetwork.responseBody : '').toContain('QUOTE_EXPIRED');

    // 변환된 세션에도 같은 탐지기가 동작한다
    const findings = detectFindings(result.session);
    const rules = new Set(findings.map((finding) => finding.rule));
    expect(rules.has('client_error')).toBe(true);
    expect(rules.has('server_error')).toBe(true);
    expect(rules.has('network_delay')).toBe(true);
    expect(rules.has('duplicate_request')).toBe(true);
    expect(rules.has('unhandled_error')).toBe(true);
    // 로그 배열에 클릭·스냅샷이 없어도 시간순으로 정렬된다
    const times = result.session.events.map((event) => event.t);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(result.session.durationMs).toBeGreaterThan(3000);
  });

  it('{ logs: [...] } 래핑도 받는다', () => {
    const wrapped = JSON.stringify({ logs: JSON.parse(sampleLogText) });
    const result = importSessionFromJson(wrapped, 'wrapped.json');
    expect(result.ok).toBe(true);
  });

  it('잘못된 입력에는 사람이 읽는 한국어 오류를 돌려준다', () => {
    const notJson = importSessionFromJson('not json at all', 'bad.json');
    expect(notJson.ok).toBe(false);
    if (!notJson.ok) expect(notJson.error).toContain('JSON');

    const random = importSessionFromJson(JSON.stringify({ hello: 'world' }), 'random.json');
    expect(random.ok).toBe(false);
    if (!random.ok) expect(random.error).toContain('세션 파일');

    const brokenSession = importSessionFromJson(
      JSON.stringify({ format: 'cs-replay-session', version: 1, exportedAt: 'x', session: { id: 'a' } }),
      'broken.json',
    );
    expect(brokenSession.ok).toBe(false);
    if (!brokenSession.ok) expect(brokenSession.error).toContain('스키마');

    const noTimestamp = importSessionFromJson(JSON.stringify([{ level: 'error', message: 'no time' }]), 'nolog.json');
    expect(noTimestamp.ok).toBe(false);
  });

  it('M-8: 임포트 시 SDK 마스킹을 적용해 URL·본문·콘솔 문자열의 민감값이 세션에 남지 않는다', () => {
    const base = Date.parse('2026-12-19T10:00:00+09:00');
    const logs = [
      {
        timestamp: base,
        level: 'info',
        method: 'POST',
        url: '/api/x?token=SECRET&page=1',
        status: 401,
        durationMs: 120,
        requestBody: 'password=hunter2&amount=1000',
        responseBody: '{"password":"hunter2","apiKey":"K-123","ok":false}',
        error: 'auth failed password=hunter2',
      },
      { timestamp: base + 100, level: 'error', message: 'GET /api/me?token=SECRET failed Authorization: Bearer eyJabc.def' },
      { timestamp: base + 200, level: 'warn', message: '<login><password>hunter2</password></login>' },
    ];
    const result = importSessionFromJson(JSON.stringify(logs), 'masked.json');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const serialized = JSON.stringify(result.session);
    expect(serialized).not.toContain('SECRET');
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('K-123');
    expect(serialized).not.toContain('eyJabc');
    const network = result.session.events.find((event) => event.type === 'network');
    expect(network?.type === 'network' ? network.url : '').toBe('/api/x?token=%5BREDACTED%5D&page=1');
    expect(network?.type === 'network' ? network.requestBody : '').toContain('password=%5BREDACTED%5D');
    expect(network?.type === 'network' ? network.requestBody : '').toContain('amount=1000');
    expect(network?.type === 'network' ? network.responseBody : '').toContain('"password":"[REDACTED]"');
  });

  it('M-8: 초·ms·µs·ns 타임스탬프를 자동 판별하고 범위 밖 값은 예외 없이 건너뛴다', () => {
    const base = Date.parse('2026-12-19T10:00:00+09:00');
    // [raw timestamp, 그 단위의 1ms 배율] — 2초 진행을 각 단위로 환산한다
    const cases: Array<[number, number]> = [
      [base / 1000, 1 / 1000],
      [base, 1],
      [base * 1e3, 1e3],
      [base * 1e6, 1e6],
    ];
    for (const [ts, unit] of cases) {
      const make = [
        { timestamp: ts, level: 'error', message: 'first' },
        { timestamp: ts + 2000 * unit, level: 'warn', message: 'second' },
      ];
      const result = importSessionFromJson(JSON.stringify(make), 'ts.json');
      expect(result.ok, String(ts)).toBe(true);
      if (!result.ok) continue;
      expect(result.session.startedAt).toBe(new Date(base).toISOString());
      expect(result.session.durationMs).toBe(2000);
      const logs = result.session.events.filter((event) => event.type === 'console');
      expect(logs).toHaveLength(2);
    }

    // 거대 숫자(1e20)에서도 throw 하지 않고 사유를 돌려준다
    const huge = importSessionFromJson(JSON.stringify([{ timestamp: 1e20, level: 'error', message: 'x' }]), 'huge.json');
    expect(huge.ok).toBe(false);
    if (!huge.ok) expect(huge.error).toContain('timestamp');
  });

  it('M-8: NDJSON·pino 숫자 level·info 로그·문자열 duration 을 지원한다', () => {
    const base = Date.parse('2026-12-19T10:00:00+09:00');
    const ndjson = [
      JSON.stringify({ time: base, level: 50, msg: 'boom' }),
      JSON.stringify({ time: base + 100, level: 40, msg: 'careful' }),
      JSON.stringify({ time: base + 200, level: 30, msg: 'started' }),
      JSON.stringify({ time: base + 300, level: 20, msg: 'debug-only' }),
      JSON.stringify({ timestamp: base + 400, level: 'info', method: 'GET', url: '/api/orders', status: 200, duration: '120' }),
    ].join('\n');
    const result = importSessionFromJson(ndjson, 'app.log.ndjson');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const consoles = result.session.events.filter((event) => event.type === 'console');
    expect(consoles.map((event) => (event.type === 'console' ? event.level : ''))).toEqual(['error', 'warn', 'info']);
    const network = result.session.events.find((event) => event.type === 'network');
    expect(network?.type === 'network' ? network.durationMs : null).toBe(120);
    // debug 는 제외되었다
    expect(JSON.stringify(result.session)).not.toContain('debug-only');

    // info 만 있는 로그도 명확한 사유 없이 허용된다
    const infoOnly = importSessionFromJson(JSON.stringify([{ timestamp: base, level: 'info', message: 'hello' }]), 'info.json');
    expect(infoOnly.ok).toBe(true);
    if (infoOnly.ok) {
      const consoleEvent = infoOnly.session.events.find((event) => event.type === 'console');
      expect(consoleEvent).toMatchObject({ level: 'info', message: 'hello' });
    }
  });

  it('M-8: Uncaught 오라벨을 고치고 수집 구간은 로컬 시간대로 표시한다', () => {
    const base = Date.parse('2026-12-19T10:00:00+09:00');
    const result = importSessionFromJson(
      JSON.stringify([
        { timestamp: base, level: 'error', message: "Uncaught TypeError: Cannot read properties of undefined (reading 'x')" },
        { timestamp: base + 10, level: 'error', message: 'Unhandled rejection: inventory lock timeout' },
        { timestamp: base + 20, level: 'error', message: 'plain console error' },
      ]),
      'uncaught.json',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const errors = result.session.events.filter((event) => event.type === 'error');
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({ kind: 'uncaught' });
    expect(errors[1]).toMatchObject({ kind: 'unhandledrejection' });
    const consoleError = result.session.events.find((event) => event.type === 'console');
    expect(consoleError).toMatchObject({ level: 'error', message: 'plain console error' });

    // 로컬 시간대 표기 (UTC ISO 문자열 그대로가 아니다)
    const collected = result.session.initialState.fields['수집 구간'] ?? '';
    expect(collected).toContain('(로컬 UTC');
    expect(collected).not.toContain('T10:00:00');
  });

  it('M-8: 2000건을 넘는 로그는 변환 단계에서 최근 1999건으로 자르지 않고 명시적으로 상한 처리한다', () => {
    const base = Date.parse('2026-12-19T10:00:00+09:00');
    const records = Array.from({ length: 2100 }, (_, i) => ({ timestamp: base + i, level: 'error', message: `err-${i}` }));
    const result = importSessionFromJson(JSON.stringify(records), 'many.json');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.session.events).toHaveLength(2000);
    expect(result.session.events[0]?.type).toBe('state');
    expect(sessionSchema.safeParse(result.session).success).toBe(true);
    expect(result.session.scenario).toContain('생략');
    const serialized = JSON.stringify(result.session);
    expect(serialized).not.toContain('err-0"');
    expect(serialized).toContain('err-2099');
  });

  it('M-8: 이상한 로그 항목에서도 예외를 밖으로 던지지 않고 사람이 읽는 오류를 돌려준다', () => {
    const weird = JSON.stringify([{ timestamp: { a: 1 }, level: 'error', message: 'x' }, { timestamp: null, level: null }]);
    const result = importSessionFromJson(weird, 'weird.json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('timestamp');
    expect(() => importSessionFromJson('', 'empty.json')).not.toThrow();
    expect(() => importSessionFromJson('{broken', 'broken.json')).not.toThrow();
  });
});
