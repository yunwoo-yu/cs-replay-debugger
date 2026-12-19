import { detectFindings } from './detector.ts';
import { buildFallbackDiagnosis } from './fallback-diagnosis.ts';
import type { DiagnoseResponse, DiagnoseStatus, DiagnoseSuccessResponse, Finding, Session } from './types.ts';

export interface ClientDiagnosisOutcome extends DiagnoseSuccessResponse {
  /** 클라이언트가 로컬에서 폴백을 돌린 경우의 사유 */
  localFallbackReason?: string;
}

/**
 * /api/diagnose 호출 클라이언트.
 * - 정상 응답(ok:true)이면 그대로 사용
 * - 정적 호스팅 등으로 API에 닿지 못하거나 응답이 깨지면, 같은 규칙 엔진으로 브라우저에서 결정론적 폴백을 만든다.
 */
export async function requestDiagnosis(
  session: Session,
  fetchImpl: typeof fetch = fetch,
): Promise<ClientDiagnosisOutcome> {
  const findings = detectFindings(session);
  try {
    const response = await fetchImpl('/api/diagnose', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session }),
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const payload = (await response.json()) as DiagnoseResponse;
      if (payload && payload.ok === true) return payload;
    }
  } catch {
    /* 네트워크 오류·정적 호스팅 등 → 로컬 폴백 */
  }
  return {
    ok: true,
    source: 'fallback',
    model: null,
    diagnosis: buildFallbackDiagnosis(session, findings),
    findings,
    fallbackReason: 'api_unreachable',
    localFallbackReason: 'api_unreachable',
    warning: '진단 API에 연결하지 못해 브라우저에서 규칙 엔진 기반 결정론적 진단을 생성했습니다.',
  };
}

export async function fetchDiagnoseStatus(fetchImpl: typeof fetch = fetch): Promise<DiagnoseStatus | null> {
  try {
    const response = await fetchImpl('/api/status');
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;
    const payload = (await response.json()) as DiagnoseStatus;
    if (payload && payload.ok === true) return payload;
    return null;
  } catch {
    return null;
  }
}

/** 진단 응답에서 findings 를 꺼내되 없으면 로컬 탐지 결과를 사용 */
export function resolveFindings(session: Session, response: ClientDiagnosisOutcome | null): Finding[] {
  return response?.findings ?? detectFindings(session);
}
