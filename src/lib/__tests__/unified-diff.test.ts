import { describe, expect, it } from 'vitest';
import { createUnifiedDiff } from '../unified-diff.ts';

describe('Unified Diff 생성기', () => {
  it('같은 코드면 빈 문자열을 반환한다', () => {
    expect(createUnifiedDiff('a.ts', 'const a = 1;\n', 'const a = 1;\n')).toBe('');
    expect(createUnifiedDiff('a.ts', 'a\r\nb\r\n', 'a\nb')).toBe('');
  });

  it('한 줄 변경을 헤더·hunk·-/+ 줄로 만든다', () => {
    const diff = createUnifiedDiff('src/example.ts', 'line1\nold\nline3\n', 'line1\nnew\nline3\n');
    expect(diff).toContain('--- a/src/example.ts');
    expect(diff).toContain('+++ b/src/example.ts');
    expect(diff).toContain('@@ -1,3 +1,3 @@');
    expect(diff).toContain(' line1');
    expect(diff).toContain('-old');
    expect(diff).toContain('+new');
    expect(diff).toContain(' line3');
  });

  it('떨어진 두 변경 구간을 별도 hunk로 나눈다', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line-${i + 1}`).join('\n');
    const after = before.replace('line-2', 'line-2-fixed').replace('line-18', 'line-18-fixed');
    const diff = createUnifiedDiff('file.ts', before, after);
    const hunks = diff.split('\n').filter((line) => line.startsWith('@@'));
    expect(hunks).toHaveLength(2);
    expect(diff).toContain('-line-2');
    expect(diff).toContain('+line-2-fixed');
    expect(diff).toContain('-line-18');
    expect(diff).toContain('+line-18-fixed');
  });

  it('가까운 변경 구간은 하나의 hunk로 합친다', () => {
    const before = 'a\nb\nc\nd\ne\nf\n';
    const after = 'a\nB\nc\nd\nE\nf\n';
    const diff = createUnifiedDiff('file.ts', before, after);
    const hunks = diff.split('\n').filter((line) => line.startsWith('@@'));
    expect(hunks).toHaveLength(1);
  });

  it('파일 끝에 추가된 줄도 올바른 범위로 표시한다', () => {
    const diff = createUnifiedDiff('a.ts', 'a\nb', 'a\nb\nc');
    expect(diff).toContain('@@ -1,2 +1,3 @@');
    expect(diff).toContain('+c');
  });

  it('선행 ./ 또는 / 경로도 a/ b/ 접두사로 정규화한다', () => {
    expect(createUnifiedDiff('./src/a.ts', 'a', 'b')).toContain('--- a/src/a.ts');
    expect(createUnifiedDiff('/src/b.ts', 'a', 'b')).toContain('+++ b/src/b.ts');
  });
});
