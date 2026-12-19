import { handleGetSessions, handlePostSession } from '../../src/server/sessions-handler';

interface PagesContext {
  request: Request;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function jsonResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * Cloudflare Pages Function: POST /api/sessions
 * SDK의 autoReport.endpoint 자동 전송(sendBeacon / fetch POST)을 받는다.
 * 수신 세션은 인메모리(아일랜드)에 최근 10건까지 보관하며 GET /api/sessions로 조회한다.
 */
export async function onRequestPost(context: PagesContext): Promise<Response> {
  const contentLength = Number(context.request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'payload_too_large', message: '세션 데이터가 너무 큽니다(2MB 이하).' }, 413);
  }

  let raw: string;
  try {
    raw = await context.request.text();
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_body', message: '요청 본문을 읽지 못했습니다.' }, 400);
  }
  // content-length 가 없는 청크 전송도 실제 바이트 수로 413 을 판정한다
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: 'payload_too_large', message: '세션 데이터가 너무 큽니다(2MB 이하).' }, 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json', message: '요청 본문이 JSON이 아닙니다.' }, 400);
  }

  const result = handlePostSession(body);
  return jsonResponse(result.body, result.status);
}

/** Cloudflare Pages Function: GET /api/sessions — 최근 수신 세션 목록(최신순) */
export async function onRequestGet(context: { request: Request }): Promise<Response> {
  let limit: number | undefined;
  try {
    const url = new URL(context.request.url);
    const rawLimit = url.searchParams.get('limit');
    if (rawLimit !== null) limit = Number(rawLimit);
  } catch {
    /* ignore */
  }
  return jsonResponse(handleGetSessions(limit), 200);
}
