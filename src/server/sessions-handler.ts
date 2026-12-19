import { sessionExportSchema, sessionSchema } from '../lib/types.ts';
import type { Session } from '../lib/types.ts';

/**
 * POST/GET /api/sessions 공용 핸들러.
 * Cloudflare Pages Function(functions/api/sessions.ts)과 Vite dev/preview 미들웨어가 같은 로직을 쓴다.
 * 수신 세션은 프로세스/아일랜드 메모리에만 최근 MAX_RECEIVED_SESSIONS 개까지 보관한다(영구 저장 아님).
 */

export interface ReceivedSession {
  receivedAt: string;
  session: Session;
}

export const MAX_RECEIVED_SESSIONS = 10;

const received: ReceivedSession[] = [];

export type PostSessionResult =
  | { ok: true; status: 201; body: { ok: true; id: string; receivedAt: string; count: number } }
  | { ok: false; status: 400 | 405 | 413; body: { ok: false; error: string; message: string } };

export function resetReceivedSessions(): void {
  received.length = 0;
}

export function listReceivedSessions(limit?: number): ReceivedSession[] {
  const take = limit && limit > 0 ? Math.min(Math.floor(limit), MAX_RECEIVED_SESSIONS) : MAX_RECEIVED_SESSIONS;
  return received.slice(-take).reverse().map((entry) => ({ receivedAt: entry.receivedAt, session: entry.session }));
}

export function handlePostSession(body: unknown, receivedAt: string = new Date().toISOString()): PostSessionResult {
  let session: Session | null = null;
  const wrapped = sessionExportSchema.safeParse(body);
  if (wrapped.success) {
    session = wrapped.data.session;
  } else {
    const direct = sessionSchema.safeParse(body);
    if (direct.success) session = direct.data;
    else if (body && typeof body === 'object' && 'session' in body) {
      const inner = sessionSchema.safeParse((body as { session: unknown }).session);
      if (inner.success) session = inner.data;
    }
  }
  if (!session) {
    return {
      ok: false,
      status: 400,
      body: { ok: false, error: 'invalid_session', message: 'ReplayLens 세션 스키마에 맞지 않는 데이터입니다.' },
    };
  }
  received.push({ receivedAt, session });
  while (received.length > MAX_RECEIVED_SESSIONS) received.shift();
  return {
    ok: true,
    status: 201,
    body: { ok: true, id: session.id, receivedAt, count: received.length },
  };
}

export function handleGetSessions(limit?: number): { ok: true; sessions: ReceivedSession[] } {
  return { ok: true, sessions: listReceivedSessions(limit) };
}
