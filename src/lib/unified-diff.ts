/**
 * 두 코드 블록(Before/After)에서 표준 Unified Diff를 만든다.
 *
 * 수정 패치 제안은 Before/After 코드를 기준으로 하고, 서버(또는 결정론적 폴백)가
 * 같은 함수로 diff를 계산해 UI·Markdown·JSON 어디서나 동일한 패치를 보여 준다.
 */

type DiffOpType = ' ' | '-' | '+';

interface DiffOp {
  type: DiffOpType;
  line: string;
  /** 이 op 이전까지 소비한 before 줄 수 */
  oldBefore: number;
  /** 이 op 이전까지 소비한 after 줄 수 */
  newBefore: number;
}

function toLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function buildOps(beforeLines: string[], afterLines: string[]): DiffOp[] {
  const n = beforeLines.length;
  const m = afterLines.length;
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const row = lcs[i] as Uint32Array;
      const nextRow = lcs[i + 1] as Uint32Array;
      if (beforeLines[i] === afterLines[j]) row[j] = (nextRow[j + 1] ?? 0) + 1;
      else row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && beforeLines[i] === afterLines[j]) {
      ops.push({ type: ' ', line: beforeLines[i] as string, oldBefore: i, newBefore: j });
      i += 1;
      j += 1;
    } else if (j < m && (i >= n || (lcs[i]?.[j + 1] ?? 0) >= (lcs[i + 1]?.[j] ?? 0))) {
      ops.push({ type: '+', line: afterLines[j] as string, oldBefore: i, newBefore: j });
      j += 1;
    } else {
      ops.push({ type: '-', line: beforeLines[i] as string, oldBefore: i, newBefore: j });
      i += 1;
    }
  }
  return ops;
}

/** 변경 구간 주변 contextLines 만 남긴 hunk 목록 */
function buildHunks(ops: DiffOp[], contextLines: number): Array<{ start: number; end: number }> {
  const changed: number[] = [];
  ops.forEach((op, index) => {
    if (op.type !== ' ') changed.push(index);
  });
  if (changed.length === 0) return [];

  const hunks: Array<{ start: number; end: number }> = [];
  let start = Math.max(0, (changed[0] as number) - contextLines);
  let lastChange = changed[0] as number;
  for (let k = 1; k < changed.length; k += 1) {
    const index = changed[k] as number;
    if (index - lastChange <= contextLines * 2 + 1) {
      lastChange = index;
      continue;
    }
    hunks.push({ start, end: Math.min(ops.length - 1, lastChange + contextLines) });
    start = Math.max(0, index - contextLines);
    lastChange = index;
  }
  hunks.push({ start, end: Math.min(ops.length - 1, lastChange + contextLines) });
  return hunks;
}

export function createUnifiedDiff(filePath: string, before: string, after: string, contextLines = 3): string {
  const beforeLines = toLines(before);
  const afterLines = toLines(after);
  if (beforeLines.join('\n') === afterLines.join('\n')) return '';

  const ops = buildOps(beforeLines, afterLines);
  const hunks = buildHunks(ops, contextLines);
  const cleanPath = filePath.replace(/^\.?\//, '');
  const out: string[] = [`--- a/${cleanPath}`, `+++ b/${cleanPath}`];

  for (const hunk of hunks) {
    const slice = ops.slice(hunk.start, hunk.end + 1);
    const oldCount = slice.filter((op) => op.type !== '+').length;
    const newCount = slice.filter((op) => op.type !== '-').length;
    const first = slice[0] as DiffOp;
    const oldStart = oldCount === 0 ? first.oldBefore : first.oldBefore + 1;
    const newStart = newCount === 0 ? first.newBefore : first.newBefore + 1;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) out.push(`${op.type}${op.line}`);
  }
  return out.join('\n');
}
