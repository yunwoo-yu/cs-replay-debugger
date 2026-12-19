import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import { getDiagnoseStatus, handleDiagnose } from './src/server/diagnose-handler.ts';
import { handleGetSessions, handlePostSession } from './src/server/sessions-handler.ts';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(payload));
}

/**
 * 로컬 `npm run dev` / `npm run preview` 에서 Cloudflare Pages Functions(/api/*)를 대신하는 미들웨어.
 * 프로덕션(Cloudflare Pages)에서는 functions/api/diagnose.ts, functions/api/status.ts 가 같은 핸들러를 호출한다.
 */
function attachApiMiddleware(middlewares: Connect.Server, env: Record<string, string>): void {
  const apiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
  const model = env.GEMINI_MODEL || process.env.GEMINI_MODEL || '';

  middlewares.use('/api/status', (req, res) => {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method_not_allowed', message: 'GET만 허용됩니다.' });
      return;
    }
    sendJson(res, 200, getDiagnoseStatus({ apiKey, model }));
  });

  middlewares.use('/api/diagnose', (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method_not_allowed', message: 'POST만 허용됩니다.' });
      return;
    }
    void (async () => {
      let body: unknown;
      try {
        const raw = await readRequestBody(req);
        body = JSON.parse(raw) as unknown;
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === 'payload_too_large';
        sendJson(res, tooLarge ? 413 : 400, {
          ok: false,
          error: tooLarge ? 'payload_too_large' : 'invalid_json',
          message: tooLarge ? '세션 데이터가 너무 큽니다(2MB 이하).' : '요청 본문이 JSON이 아닙니다.',
        });
        return;
      }
      const result = await handleDiagnose(body, { apiKey, model });
      sendJson(res, result.ok ? 200 : 400, result);
    })();
  });

  // SDK autoReport.endpoint 수신: POST /api/sessions, 수신 목록: GET /api/sessions
  middlewares.use('/api/sessions', (req, res) => {
    if (req.method === 'GET') {
      try {
        const url = new URL(req.url ?? '/api/sessions', 'http://127.0.0.1');
        const rawLimit = url.searchParams.get('limit');
        sendJson(res, 200, handleGetSessions(rawLimit !== null ? Number(rawLimit) : undefined));
      } catch {
        sendJson(res, 200, handleGetSessions());
      }
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method_not_allowed', message: 'GET·POST만 허용됩니다.' });
      return;
    }
    void (async () => {
      let body: unknown;
      try {
        const raw = await readRequestBody(req);
        body = JSON.parse(raw) as unknown;
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === 'payload_too_large';
        sendJson(res, tooLarge ? 413 : 400, {
          ok: false,
          error: tooLarge ? 'payload_too_large' : 'invalid_json',
          message: tooLarge ? '세션 데이터가 너무 큽니다(2MB 이하).' : '요청 본문이 JSON이 아닙니다.',
        });
        return;
      }
      const result = handlePostSession(body);
      sendJson(res, result.status, result.body);
    })();
  });
}

function diagnoseApiPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'cs-replay-debugger-api',
    configureServer(server) {
      attachApiMiddleware(server.middlewares, env);
      const apiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
      server.httpServer?.once('listening', () => {
        server.config.logger.info(
          apiKey
            ? '  ➜ /api/diagnose: Gemini API 연결됨 (GEMINI_API_KEY 설정됨)'
            : '  ➜ /api/diagnose: Gemini API 키 미설정 — 결정론적 폴백 진단으로 동작합니다',
        );
      });
    },
    configurePreviewServer(server) {
      attachApiMiddleware(server.middlewares, env);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss(), diagnoseApiPlugin(env)],
    resolve: {
      alias: {
        // 앱은 packages/replay-lens-sdk 의 소스를 그대로 사용한다 (빌드 산출물 dist 를 기다리지 않음)
        '@replay-lens/sdk': fileURLToPath(new URL('./packages/replay-lens-sdk/src/index.ts', import.meta.url)),
      },
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
    },
    preview: {
      host: '127.0.0.1',
      port: 4173,
    },
  };
});
