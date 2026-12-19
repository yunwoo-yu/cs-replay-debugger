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
});
