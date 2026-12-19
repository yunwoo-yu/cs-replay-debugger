import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_RECEIVED_SESSIONS,
  handleGetSessions,
  handlePostSession,
  resetReceivedSessions,
} from '../sessions-handler.ts';
import { prerecordedSessions } from '../../data/sessions.ts';
import type { Session } from '../../lib/types.ts';

const sample = prerecordedSessions[0] as Session;

describe('POST/GET /api/sessions 핸들러', () => {
  beforeEach(() => {
    resetReceivedSessions();
  });

  it('스키마에 맞지 않는 본문은 400 invalid_session 을 돌려준다', () => {
    expect(handlePostSession({ nothing: true })).toMatchObject({
      ok: false,
      status: 400,
      body: { ok: false, error: 'invalid_session' },
    });
    expect(handlePostSession(null)).toMatchObject({ ok: false, status: 400 });
    expect(handlePostSession([{ a: 1 }])).toMatchObject({ ok: false, status: 400 });
  });

  it('ReplayLens 내보내기 래퍼·{ session }·Session 원본을 모두 201 로 수신한다', () => {
    const wrapped = handlePostSession(
      { format: 'cs-replay-session', version: 1, exportedAt: '2026-12-20T00:00:00.000Z', session: { ...sample, id: 'sess-wrap' } },
      '2026-12-20T01:00:00.000Z',
    );
    expect(wrapped).toMatchObject({ ok: true, status: 201, body: { ok: true, id: 'sess-wrap', receivedAt: '2026-12-20T01:00:00.000Z', count: 1 } });

    const nested = handlePostSession({ session: { ...sample, id: 'sess-nested' } });
    expect(nested).toMatchObject({ ok: true, status: 201, body: { id: 'sess-nested', count: 2 } });

    const raw = handlePostSession({ ...sample, id: 'sess-raw' });
    expect(raw).toMatchObject({ ok: true, status: 201, body: { id: 'sess-raw', count: 3 } });

    const list = handleGetSessions();
    expect(list.ok).toBe(true);
    expect(list.sessions.map((entry) => entry.session.id)).toEqual(['sess-raw', 'sess-nested', 'sess-wrap']);
    expect(list.sessions[0]?.receivedAt).toBeTruthy();
  });

  it('최근 MAX_RECEIVED_SESSIONS 건만 보관하고 limit 을 적용한다', () => {
    for (let index = 0; index < MAX_RECEIVED_SESSIONS + 5; index += 1) {
      const result = handlePostSession({ ...sample, id: `sess-${index}` });
      expect(result.ok).toBe(true);
    }
    const list = handleGetSessions();
    expect(list.sessions).toHaveLength(MAX_RECEIVED_SESSIONS);
    expect(list.sessions[0]?.session.id).toBe(`sess-${MAX_RECEIVED_SESSIONS + 4}`);
    expect(list.sessions.at(-1)?.session.id).toBe('sess-5');
    expect(handleGetSessions(3).sessions).toHaveLength(3);
  });
});
