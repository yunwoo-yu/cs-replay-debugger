import { sessionSchema } from './types.ts';
import type { Session } from './types.ts';

export interface ReceivedSessionItem {
  receivedAt: string;
  session: Session;
}

/** GET /api/sessions 로 SDK autoReport.endpoint 가 수신한 최근 세션 목록을 가져온다 */
export async function fetchReceivedSessions(fetchImpl: typeof fetch = fetch): Promise<ReceivedSessionItem[]> {
  try {
    const response = await fetchImpl('/api/sessions', { headers: { accept: 'application/json' } });
    if (!response || !response.ok) return [];
    const contentType = response.headers?.get?.('content-type') ?? '';
    if (!contentType.includes('application/json')) return [];
    const payload = (await response.json()) as { ok?: boolean; sessions?: unknown };
    if (!payload || payload.ok !== true || !Array.isArray(payload.sessions)) return [];
    const items: ReceivedSessionItem[] = [];
    for (const raw of payload.sessions) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as { receivedAt?: unknown; session?: unknown };
      const parsed = sessionSchema.safeParse(entry.session);
      if (!parsed.success) continue;
      items.push({ receivedAt: typeof entry.receivedAt === 'string' ? entry.receivedAt : '', session: parsed.data });
    }
    return items;
  } catch {
    return [];
  }
}
