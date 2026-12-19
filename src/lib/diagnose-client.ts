import { detectFindings } from './detector.ts';
import { buildFallbackDiagnosis } from './fallback-diagnosis.ts';
import type { DiagnoseResponse, DiagnoseStatus, DiagnoseSuccessResponse, Finding, Session } from './types.ts';

export interface ClientDiagnosisOutcome extends DiagnoseSuccessResponse {
  /** 클라이언트가 로컬에서 폴백을 돌린 경우의 사유 */
  localFallbackReason?: string;
}

function localFallback(
  session: Session,
  findings: Finding[],
  reason: string,
  warning: string,
): ClientDiagnosisOutcome {
  return {
    ok: true,
    source: 'fallback',
    model: null,
    diagnosis: buildFallbackDiagnosis(session, findings),
    findings,
    fallbackReason: reason,
    localFallbackReason: reason,
    warning,
  };
}

/**
 * /api/diagnose 호출 클라이언트.
 * - 정상 응답(ok:true)이면 그대로 사용
 * - 서버가 ok:false + message 를 돌려주면(400/413 등) 서버 메시지를 그대로 노출하면서 로컬 폴백을 만든다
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
      let payload: DiagnoseResponse | null = null;
      try {
        payload = (await response.json()) as DiagnoseResponse;
      } catch {
        payload = null;
      }
      if (payload && payload.ok === true) return payload;
      if (payload && payload.ok === false) {
        const reason = `server_${payload.error}`;
        const serverMessage = typeof payload.message === 'string' && payload.message.trim() !== '' ? payload.message.trim() : '';
        const warning = serverMessage
          ? `${serverMessage} 브라우저에서 규칙 엔진 기반 결정론적 진단으로 대체했습니다.`
          : `진단 API 오류(${payload.error})로 브라우저에서 규칙 엔진 기반 결정론적 진단을 생성했습니다.`;
        return localFallback(session, findings, reason, warning);
      }
    }
    if (!response.ok) {
      const status = response.status;
      const reason = `api_http_${status}`;
      return localFallback(
        session,
        findings,
        reason,
        `진단 API 오류(HTTP ${status})로 브라우저에서 규칙 엔진 기반 결정론적 진단을 생성했습니다. 잠시 후 다시 시도해 주세요.`,
      );
    }
  } catch {
    /* 네트워크 오류·정적 호스팅 등 → 로컬 폴백 */
  }
  return localFallback(
    session,
    findings,
    'api_unreachable',
    '진단 API에 연결하지 못해 브라우저에서 규칙 엔진 기반 결정론적 진단을 생성했습니다.',
  );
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
