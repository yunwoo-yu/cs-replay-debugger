import { describe, expect, it } from 'vitest';
import { prerecordedSessions } from '../sessions.ts';
import { sessionSchema } from '../../lib/types.ts';

describe('사전 녹화 세션 데이터', () => {
  it('5종이 서로 다른 id 로 준비되어 있다', () => {
    expect(prerecordedSessions).toHaveLength(5);
    expect(new Set(prerecordedSessions.map((s) => s.id)).size).toBe(5);
  });

  it('모든 세션이 스키마를 통과하고 시간순으로 정렬되어 있다', () => {
    for (const session of prerecordedSessions) {
      expect(sessionSchema.safeParse(session).success).toBe(true);
      const times = session.events.map((event) => event.t);
      expect([...times].sort((a, b) => a - b)).toEqual(times);
      expect(session.events.length).toBeGreaterThan(10);
      expect(session.durationMs).toBeGreaterThanOrEqual(Math.max(...times));
    }
  });

  it('민감값은 [REDACTED] 로만 저장되어 있다', () => {
    const flattened = JSON.stringify(prerecordedSessions);
    expect(flattened).not.toMatch(/hunter2|eyJhbGci/);
    for (const session of prerecordedSessions) {
      for (const event of session.events) {
        if (event.type === 'input' && event.sensitive) expect(event.value).toBe('[REDACTED]');
        if (event.type === 'network') {
          const bodies = `${event.requestBody ?? ''} ${event.responseBody ?? ''}`;
          expect(bodies).not.toMatch(/"(password|refreshToken|phone|code)":"(?!\[REDACTED\])/);
        }
      }
    }
    expect(flattened).toContain('[REDACTED]');
  });

  it('세션마다 제보 시나리오와 시작 상태가 채워져 있다', () => {
    for (const session of prerecordedSessions) {
      expect(session.scenario.length).toBeGreaterThan(10);
      expect(session.initialState.screen.length).toBeGreaterThan(0);
      expect(session.env.source).toBe('prerecorded');
    }
  });
});
