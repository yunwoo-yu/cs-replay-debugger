import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as sdk from '../src/index.ts';

describe('replay-lens-sdk public entry', () => {
  it('핵심 API(createSessionRecorder, maskSensitiveValue, exportSessionJson 등)를 export 한다', () => {
    expect(typeof sdk.createSessionRecorder).toBe('function');
    expect(typeof sdk.maskSensitiveValue).toBe('function');
    expect(typeof sdk.exportSessionJson).toBe('function');
    expect(typeof sdk.downloadSessionJson).toBe('function');
    expect(typeof sdk.buildSessionExport).toBe('function');
    expect(typeof sdk.diffSnapshots).toBe('function');
    expect(typeof sdk.sendSession).toBe('function');
    expect(sdk.REDACTED).toBe('[REDACTED]');
  });

  it('이전 이름(createRecorder, maskValue)은 새 API 의 별칭이다', () => {
    expect(sdk.createRecorder).toBe(sdk.createSessionRecorder);
    expect(sdk.maskValue).toBe(sdk.maskSensitiveValue);
  });

  it('런타임 의존성이 0개인 패키지다 (dependencies 없음 · 동적 import/require 없음)', () => {
    const pkgPath = resolve(__dirname, '../package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      exports?: Record<string, unknown>;
      types?: string;
    };
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.peerDependencies ?? {}).toEqual({});
    expect(pkg.types).toBe('./dist/index.d.ts');
    expect(pkg.exports?.['.']).toBeDefined();

    // SDK 소스에는 React·Zod 등 외부 패키지 import 가 없어야 한다 (상대 경로만 허용)
    for (const file of ['index.ts', 'recorder.ts', 'auto-report.ts', 'masking.ts', 'state-diff.ts', 'session-export.ts', 'types.ts']) {
      const source = readFileSync(resolve(__dirname, '../src', file), 'utf8');
      const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '');
      expect(specifiers.filter((specifier) => !specifier.startsWith('./')), file).toEqual([]);
    }
  });
});
