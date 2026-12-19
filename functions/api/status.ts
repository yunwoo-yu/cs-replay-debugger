import { getDiagnoseStatus } from '../../src/server/diagnose-handler';

interface Env {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
}

/** Cloudflare Pages Function: GET /api/status — Gemini 키 설정 여부만 알려 준다(키 값 자체는 노출하지 않음). */
export async function onRequestGet(context: PagesContext): Promise<Response> {
  const status = getDiagnoseStatus({
    apiKey: context.env.GEMINI_API_KEY,
    model: context.env.GEMINI_MODEL,
  });
  return new Response(JSON.stringify(status), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
