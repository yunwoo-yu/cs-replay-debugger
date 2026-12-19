import { handleDiagnose } from '../../src/server/diagnose-handler';

interface Env {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function jsonResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * Cloudflare Pages Function: POST /api/diagnose
 * GEMINI_API_KEY 는 Cloudflare Pages 프로젝트 환경변수(암호화)에만 둔다. 브라우저로 내려보내지 않는다.
 * 응답에는 핵심 진단과 함께 수정 패치(fixPatch)·회귀 테스트(regressionTest)·GitHub Issue 초안(issueDraft)·
 * CS 회신 문안(csReply)이 모두 포함된다(키 미설정·오류 시 결정론적 폴백 산출물).
 */
export async function onRequestPost(context: PagesContext): Promise<Response> {
  const contentLength = Number(context.request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'payload_too_large', message: '세션 데이터가 너무 큽니다(2MB 이하).' }, 413);
  }

  // content-length 헤더가 없거나 작게 보고돼도 실제 바이트 수로 413 을 판정한다
  let raw: string;
  try {
    raw = await context.request.text();
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_body', message: '요청 본문을 읽지 못했습니다.' }, 400);
  }
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'payload_too_large', message: '세션 데이터가 너무 큽니다(2MB 이하).' }, 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json', message: '요청 본문이 JSON이 아닙니다.' }, 400);
  }

  const result = await handleDiagnose(body, {
    apiKey: context.env.GEMINI_API_KEY,
    model: context.env.GEMINI_MODEL,
  });
  return jsonResponse(result, result.ok ? 200 : 400);
}
