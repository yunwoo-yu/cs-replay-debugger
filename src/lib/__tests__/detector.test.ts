import { describe, expect, it } from 'vitest';
import { detectFindings, responseIndicatesSuccess, summarizeFindings } from '../detector.ts';
import { diffSnapshots } from '../state-diff.ts';
import type { Session, SessionEvent, UiSnapshot } from '../types.ts';
import { prerecordedSessions } from '../../data/sessions.ts';

const baseSnapshot: UiSnapshot = { screen: '화면', path: '/', fields: { '진행 상태': '대기' }, flags: [] };

type EventDraft = {
  [K in SessionEvent['type']]: Omit<Extract<SessionEvent, { type: K }>, 'id'> & { id?: string };
}[SessionEvent['type']];

function makeSession(events: EventDraft[], initialState: UiSnapshot = baseSnapshot, durationMs = 20_000): Session {
  let previous: UiSnapshot = initialState;
  const complete: SessionEvent[] = events.map((event, index) => {
    const id = event.id ?? `e${index}`;
    if (event.type === 'state') {
      const diff = JSON.stringify(previous) === JSON.stringify(event.snapshot) ? [] : diffSnapshots(previous, event.snapshot);
      previous = event.snapshot;
      return { ...event, id, diff } as SessionEvent;
    }
    return { ...event, id } as SessionEvent;
  });
  return {
    id: 'test',
    title: 'test',
    appName: 'test',
    category: 'test',
    tags: [],
    scenario: '',
    startedAt: '2026-12-19T00:00:00+09:00',
    durationMs,
    env: { url: 'https://test.local' },
    initialState,
    events: complete,
  };
}

const net = (t: number, overrides: Partial<Extract<SessionEvent, { type: 'network' }>> = {}): Extract<SessionEvent, { type: 'network' }> => ({
  id: '',
  t,
  type: 'network',
  method: 'POST',
  url: 'https://test.local/api/orders',
  status: 200,
  durationMs: 100,
  requestBody: '{"a":1}',
  responseBody: null,
  error: null,
  ...overrides,
});

describe('결정론적 탐지기 — 규칙별', () => {
  it('1. auth_failure: 쓰기 요청 401은 critical, 단독 GET 401·403은 warning', () => {
    const writeAuth = detectFindings(makeSession([net(100, { status: 401 })]));
    expect(writeAuth.filter((f) => f.rule === 'auth_failure')).toHaveLength(1);
    expect(writeAuth[0]?.severity).toBe('critical');

    const getAuth = detectFindings(makeSession([net(100, { method: 'GET', status: 401 })]));
    expect(getAuth[0]?.severity).toBe('warning');

    const forbidden = detectFindings(makeSession([net(100, { method: 'GET', status: 403 })]));
    expect(forbidden[0]?.rule).toBe('auth_failure');
    expect(forbidden[0]?.title).toContain('403');
  });

  it('2. server_error: 5xx는 critical', () => {
    const findings = detectFindings(makeSession([net(100, { status: 503, responseBody: '{"message":"일시 중단"}' })]));
    const server = findings.filter((f) => f.rule === 'server_error');
    expect(server).toHaveLength(1);
    expect(server[0]?.severity).toBe('critical');
    expect(server[0]?.summary).toContain('일시 중단');
  });

  it('3. client_error: 401/403 을 제외한 4xx는 warning', () => {
    const findings = detectFindings(
      makeSession([
        net(100, { status: 410, responseBody: '{"error":"QUOTE_EXPIRED","message":"주문서가 만료되었습니다"}' }),
        net(400, { status: 409 }),
      ]),
    );
    const client = findings.filter((f) => f.rule === 'client_error');
    expect(client).toHaveLength(2);
    expect(client.every((f) => f.severity === 'warning')).toBe(true);
    expect(client[0]?.summary).toContain('주문서가 만료되었습니다');
  });

  it('4. duplicate_request: 같은 요청이 짧은 간격으로 반복되면 critical, GET 은 800ms 이내만', () => {
    const postDup = detectFindings(
      makeSession([
        net(1000, { t: 1000 }),
        net(1000, { t: 1400 }),
      ]),
    );
    expect(postDup.filter((f) => f.rule === 'duplicate_request')).toHaveLength(1);
    expect(postDup.find((f) => f.rule === 'duplicate_request')?.severity).toBe('critical');

    // GET 은 800ms 를 넘으면 폴링으로 간주해 잡지 않는다
    const slowPoll = detectFindings(
      makeSession([
        net(1000, { method: 'GET', requestBody: null }),
        net(1000, { method: 'GET', requestBody: null, t: 1900 }),
      ]),
    );
    expect(slowPoll.filter((f) => f.rule === 'duplicate_request')).toEqual([]);

    const fastDoubleGet = detectFindings(
      makeSession([
        net(1000, { method: 'GET', requestBody: null }),
        net(1000, { method: 'GET', requestBody: null, t: 1250 }),
      ]),
    );
    const dup = fastDoubleGet.filter((f) => f.rule === 'duplicate_request');
    expect(dup).toHaveLength(1);
    expect(dup[0]?.severity).toBe('warning');

    // 본문이 다르면 다른 요청으로 본다 (주문서 재발급 등)
    const differentBody = detectFindings(
      makeSession([
        net(1000, { requestBody: '{"quoteId":"Q1"}' }),
        net(1000, { t: 1300, requestBody: '{"quoteId":"Q1","renew":true}' }),
      ]),
    );
    expect(differentBody.filter((f) => f.rule === 'duplicate_request')).toEqual([]);

    // 3연타는 cluster 하나로 묶고 두 번째 요청을 마커로 삼는다
    const triple = detectFindings(makeSession([net(1000), net(1000, { t: 1700 }), net(1000, { t: 2500 })]));
    const tripleDup = triple.filter((f) => f.rule === 'duplicate_request');
    expect(tripleDup).toHaveLength(1);
    expect(tripleDup[0]?.title).toContain('×3');
    expect(tripleDup[0]?.t).toBe(1700);
  });

  it('5. network_delay: 2초 이상은 warning, 4초 이상은 critical', () => {
    const ok = detectFindings(makeSession([net(100, { durationMs: 1999 })]));
    expect(ok.filter((f) => f.rule === 'network_delay')).toEqual([]);

    const warn = detectFindings(makeSession([net(100, { durationMs: 2500 })]));
    expect(warn.find((f) => f.rule === 'network_delay')?.severity).toBe('warning');

    const critical = detectFindings(makeSession([net(100, { durationMs: 4200, status: 0, error: 'timeout' })]));
    expect(critical.find((f) => f.rule === 'network_delay')?.severity).toBe('critical');
  });

  it('6a. state_mismatch: 실패 직후 화면이 "완료"로 바뀌면 잡는다 (성공 직후는 통과)', () => {
    const failedThenDone = detectFindings(
      makeSession([
        net(1000, { status: 401, durationMs: 100 }),
        {
          id: '',
          t: 1300,
          type: 'state',
          snapshot: { screen: '화면', path: '/', fields: { '진행 상태': '승인 완료' }, flags: [] },
          diff: [],
        },
      ]),
    );
    const mismatch = failedThenDone.filter((f) => f.rule === 'state_mismatch');
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0]?.severity).toBe('critical');
    expect(mismatch[0]?.title).toContain('승인 완료');
    expect(mismatch[0]?.relatedEventIds).toHaveLength(2);

    const okThenDone = detectFindings(
      makeSession([
        net(1000, { status: 200, durationMs: 100 }),
        {
          id: '',
          t: 1300,
          type: 'state',
          snapshot: { screen: '화면', path: '/', fields: { '진행 상태': '승인 완료' }, flags: [] },
          diff: [],
        },
      ]),
    );
    expect(okThenDone.filter((f) => f.rule === 'state_mismatch')).toEqual([]);
  });

  it('6b. state_mismatch: 서버가 PAID 를 반환했는데 화면이 2.5초 넘게 pending 이면 잡는다', () => {
    const pendingState: UiSnapshot = {
      screen: '확인',
      path: '/',
      fields: { '진행 상태': '완료 확인 중...' },
      flags: [],
    };
    const findings = detectFindings(
      makeSession(
        [
          { id: '', t: 100, type: 'state', snapshot: pendingState, diff: [] },
          net(1000, {
            method: 'GET',
            requestBody: null,
            t: 1000,
            durationMs: 500,
            responseBody: '{"status":"PAID"}',
          }),
          {
            id: '',
            t: 6000,
            type: 'state',
            snapshot: { screen: '확인', path: '/', fields: { '진행 상태': '입력 중' }, flags: [] },
            diff: [],
          },
        ],
        pendingState,
      ),
    );
    const mismatch = findings.filter((f) => f.rule === 'state_mismatch');
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0]?.title).toContain('PAID');
    expect(mismatch[0]?.t).toBe(100);

    const quickRecovery = detectFindings(
      makeSession(
        [
          { id: '', t: 100, type: 'state', snapshot: pendingState, diff: [] },
          net(1000, { method: 'GET', requestBody: null, t: 1000, durationMs: 500, responseBody: '{"status":"PAID"}' }),
          {
            id: '',
            t: 2500,
            type: 'state',
            snapshot: { screen: '확인', path: '/', fields: { '진행 상태': '완료' }, flags: [] },
            diff: [],
          },
        ],
        pendingState,
      ),
    );
    expect(quickRecovery.filter((f) => f.rule === 'state_mismatch')).toEqual([]);
  });

  it('6c. state_mismatch: 서버가 ACTIVE 로 완료했는데 이후 화면이 실패를 표시하면 잡는다', () => {
    const findings = detectFindings(
      makeSession([
        net(1000, { status: 200, durationMs: 400, responseBody: '{"status":"ACTIVE"}' }),
        {
          id: '',
          t: 2000,
          type: 'state',
          snapshot: { screen: '화면', path: '/', fields: { '진행 상태': '결제 실패' }, flags: [] },
          diff: [],
        },
      ]),
    );
    const mismatch = findings.filter((f) => f.rule === 'state_mismatch');
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0]?.title).toContain('결제 실패');
  });

  it('7. unhandled_error: error 이벤트는 critical, Uncaught 콘솔은 warning', () => {
    const findings = detectFindings(
      makeSession([
        { id: '', t: 100, type: 'error', kind: 'uncaught', message: "TypeError: Cannot read properties of null (reading 'x')", stack: 'at foo (a.ts:1)' },
        { id: '', t: 200, type: 'console', level: 'error', message: 'Uncaught (in promise) TypeError: boom' },
        { id: '', t: 300, type: 'console', level: 'error', message: '[api] 실패 500' },
      ]),
    );
    const unhandled = findings.filter((f) => f.rule === 'unhandled_error');
    expect(unhandled).toHaveLength(2);
    expect(unhandled[0]?.severity).toBe('critical');
    expect(unhandled[1]?.severity).toBe('warning');
  });

  it('M-11: duplicate_request 키는 (마스킹된) 쿼리스트링을 포함해 검색·페이지네이션 오탐을 막는다', () => {
    const differentQueries = detectFindings(
      makeSession([
        net(1000, { method: 'GET', requestBody: null, url: 'https://test.local/api/search?q=a' }),
        net(1000, { method: 'GET', requestBody: null, t: 1250, url: 'https://test.local/api/search?q=ab' }),
      ]),
    );
    expect(differentQueries.filter((f) => f.rule === 'duplicate_request')).toEqual([]);

    const pages = detectFindings(
      makeSession([
        net(1000, { method: 'GET', requestBody: null, url: 'https://test.local/api/orders?page=1' }),
        net(1000, { method: 'GET', requestBody: null, t: 1250, url: 'https://test.local/api/orders?page=2' }),
      ]),
    );
    expect(pages.filter((f) => f.rule === 'duplicate_request')).toEqual([]);

    const sameQuery = detectFindings(
      makeSession([
        net(1000, { method: 'GET', requestBody: null, url: 'https://test.local/api/search?q=a&token=%5BREDACTED%5D' }),
        net(1000, { method: 'GET', requestBody: null, t: 1250, url: 'https://test.local/api/search?q=a&token=other' }),
      ]),
    );
    // 민감 쿼리 값이 달라도 마스킹된 키로 묶어 같은 요청으로 판별한다
    expect(sameQuery.filter((f) => f.rule === 'duplicate_request')).toHaveLength(1);
  });

  it('L-5: sanitizeBody 로 잘려 JSON.parse 가 실패해도 응답 본문의 상태 키를 안전하게 읽는다', () => {
    const truncated = '{"orderId":"ORD-1","status":"PAID","amount":49000,"items":[{"note":"trunc';
    expect(responseIndicatesSuccess(truncated)).toEqual({ ok: true, detail: 'status=PAID' });
    expect(responseIndicatesSuccess('{"data":{"status":"PAID"}}')).toEqual({ ok: true, detail: 'status=PAID' });
    expect(responseIndicatesSuccess('{"approved":true,"note":"trunc')).toEqual({ ok: true, detail: 'approved=true' });
    expect(responseIndicatesSuccess('{"status":"PENDING"}')).toEqual({ ok: false, detail: '' });

    // 잘린 응답 본문이어도 상태 불일치(b) 탐지가 동작한다
    const pendingState: UiSnapshot = { screen: '확인', path: '/', fields: { '진행 상태': '완료 확인 중...' }, flags: [] };
    const findings = detectFindings(
      makeSession(
        [
          { id: '', t: 100, type: 'state', snapshot: pendingState, diff: [] },
          net(1000, {
            method: 'GET',
            requestBody: null,
            t: 1000,
            durationMs: 500,
            responseBody: '{"status":"PAID","items":[{"note":"trunc',
          }),
          { id: '', t: 6000, type: 'state', snapshot: { screen: '확인', path: '/', fields: { '진행 상태': '입력 중' }, flags: [] }, diff: [] },
        ],
        pendingState,
      ),
    );
    expect(findings.filter((f) => f.rule === 'state_mismatch')).toHaveLength(1);
  });

  it('아무 신호도 없는 정상 세션은 빈 배열', () => {
    const normal = detectFindings(
      makeSession([
        { id: '', t: 100, type: 'route', path: '/home' },
        { id: '', t: 200, type: 'click', label: '조회' },
        net(300, { method: 'GET', requestBody: null, status: 200, durationMs: 120 }),
        net(1400, { method: 'GET', requestBody: null, status: 200, durationMs: 150 }),
      ]),
    );
    expect(normal).toEqual([]);
  });
});

describe('결정론적 탐지기 — 사전 녹화 세션 5종', () => {
  const expectedRules: Record<string, Record<string, number>> = {
    'sess-checkout-return-401': { auth_failure: 2, network_delay: 2, state_mismatch: 1, duplicate_request: 1, client_error: 1 },
    'sess-admin-multitab-401': { auth_failure: 3, duplicate_request: 1, state_mismatch: 1, unhandled_error: 1 },
    'sess-cart-expired-stockout': {
      client_error: 2,
      network_delay: 2,
      duplicate_request: 1,
      server_error: 1,
      state_mismatch: 1,
      unhandled_error: 1,
    },
    'sess-subscription-renew-5xx-retry': { server_error: 3, duplicate_request: 1, network_delay: 1, state_mismatch: 1 },
    'sess-oauth-callback-timeout': { duplicate_request: 1, network_delay: 1, server_error: 1, unhandled_error: 1 },
  };

  for (const session of prerecordedSessions) {
    it(`${session.id} 의 탐지 결과가 기대 규칙 집합과 일치한다`, () => {
      const findings = detectFindings(session);
      expect(summarizeFindings(findings)).toEqual(expectedRules[session.id]);
      // 모든 마커는 실제 세션의 이벤트를 가리켜야 한다
      const ids = new Set(session.events.map((event) => event.id));
      for (const finding of findings) {
        expect(ids.has(finding.eventId), `${finding.id} ${finding.title}`).toBe(true);
        for (const related of finding.relatedEventIds) expect(ids.has(related)).toBe(true);
        expect(finding.t).toBeLessThanOrEqual(session.durationMs);
      }
    });
  }

  it('같은 세션을 두 번 분석해도 결과가 완전히 같다 (결정론적)', () => {
    const a = detectFindings(prerecordedSessions[0] as (typeof prerecordedSessions)[number]);
    const b = detectFindings(prerecordedSessions[0] as (typeof prerecordedSessions)[number]);
    expect(a).toEqual(b);
  });
});
