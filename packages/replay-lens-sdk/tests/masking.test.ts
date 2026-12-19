import { describe, expect, it } from 'vitest';
import {
  REDACTED,
  formatConsoleArgs,
  isSensitiveInputElement,
  isSensitiveKey,
  maskFormEncoded,
  maskSensitiveText,
  maskValue,
  sanitizeBody,
  stripSensitiveQuery,
} from '../src/masking.ts';

describe('masking', () => {
  it('민감 키 이름을 판별한다 (API 키·OTP·cc-* autocomplete 포함)', () => {
    for (const key of [
      'password',
      'accessToken',
      'refresh_token',
      'authorization',
      'rrno',
      'cardNumber',
      'phone',
      '주민번호',
      'x-api-key',
      'apiKey',
      'api_key',
      'accessKey',
      'access_key',
      'privateKey',
      'private_key',
      'otp',
      'one-time-code',
      'one_time',
      'cc-number',
      'cc-csc',
      'cc-exp',
      'creditCard',
    ]) {
      expect(isSensitiveKey(key), key).toBe(true);
    }
    for (const key of ['amount', 'orderId', 'email', 'region', 'status', 'idempotency-key', 'page']) {
      expect(isSensitiveKey(key), key).toBe(false);
    }
  });

  it('객체에서 민감 키 값만 [REDACTED]로 바꾸고 일반 값은 유지한다', () => {
    const masked = maskValue({
      orderId: 'DN-1',
      amount: 100000,
      accessToken: 'eyJ.abc.def',
      nested: { password: 'hunter2', user: { name: '김윤우', phone: '010-0000-0000' } },
      items: [{ name: '버섯', cardNumber: '4111111111111111' }],
    }) as Record<string, unknown>;

    expect(masked.orderId).toBe('DN-1');
    expect(masked.amount).toBe(100000);
    expect(masked.accessToken).toBe(REDACTED);
    const nested = masked.nested as Record<string, unknown>;
    expect(nested.password).toBe(REDACTED);
    expect((nested.user as Record<string, unknown>).name).toBe('김윤우');
    expect((nested.user as Record<string, unknown>).phone).toBe(REDACTED);
    expect((masked.items as Array<Record<string, unknown>>)[0]?.name).toBe('버섯');
    expect((masked.items as Array<Record<string, unknown>>)[0]?.cardNumber).toBe(REDACTED);
  });

  it('URL 쿼리스트링·해시의 민감 키만 마스킹하고 상대 URL 은 원래 경로를 유지한다 (L-8)', () => {
    expect(stripSensitiveQuery('https://a.test/cb?token=abc123&page=2&refreshToken=xyz')).toBe(
      'https://a.test/cb?token=%5BREDACTED%5D&page=2&refreshToken=%5BREDACTED%5D',
    );
    expect(stripSensitiveQuery('/api/orders?id=77&mode=list')).toBe('/api/orders?id=77&mode=list');
    // 상대 URL 에 http://localhost 를 붙이지 않는다
    expect(stripSensitiveQuery('/api/me?token=abc')).toBe('/api/me?token=%5BREDACTED%5D');
    expect(stripSensitiveQuery('/api/me?token=abc')).not.toContain('localhost');
    // OAuth hash 토큰
    expect(stripSensitiveQuery('https://auth.example/callback#access_token=SECRET&token_type=bearer')).toBe(
      'https://auth.example/callback#access_token=%5BREDACTED%5D&token_type=bearer',
    );
    // hash 라우팅 내부 쿼리
    expect(stripSensitiveQuery('/#/cb?access_token=SECRET&page=1')).toBe('/#/cb?access_token=%5BREDACTED%5D&page=1');
    expect(stripSensitiveQuery('/api/me?api_key=K-123&x=1')).toBe('/api/me?api_key=%5BREDACTED%5D&x=1');
  });

  it('form-urlencoded(URLSearchParams) 본문의 민감 키를 마스킹한다 (H-1)', () => {
    const body = new URLSearchParams({ email: 'a@b.com', password: 'hunter2', token: 'tok-abc' }).toString();
    const masked = sanitizeBody(body);
    expect(masked).toContain('email=a%40b.com');
    expect(masked).toContain('password=%5BREDACTED%5D');
    expect(masked).toContain('token=%5BREDACTED%5D');
    expect(masked).not.toContain('hunter2');
    expect(masked).not.toContain('tok-abc');
    expect(maskFormEncoded('page=2&api_key=K123&q=abc')).toBe('page=2&api_key=%5BREDACTED%5D&q=abc');
  });

  it('XML 태그와 문자열 내 key=value 패턴을 마스킹한다 (H-1)', () => {
    const xml = '<login><user>kim</user><password>hunter2</password><token>abc</token><otp>123456</otp></login>';
    const masked = sanitizeBody(xml);
    expect(masked).toContain('<user>kim</user>');
    expect(masked).toContain('<password>[REDACTED]</password>');
    expect(masked).toContain('<token>[REDACTED]</token>');
    expect(masked).toContain('<otp>[REDACTED]</otp>');
    expect(masked).not.toContain('hunter2');
    expect(masked).not.toContain('123456');

    const text = 'login failed password=hunter2&token=abc123 user=kim';
    const maskedText = sanitizeBody(text);
    expect(maskedText).toContain('password=[REDACTED]');
    expect(maskedText).toContain('token=[REDACTED]');
    expect(maskedText).toContain('user=kim');
    expect(maskedText).not.toContain('hunter2');
  });

  it('이중 인코딩된 JSON·URL 인코딩 JSON 내부까지 마스킹한다 (H-1)', () => {
    const outer = JSON.stringify({ payload: JSON.stringify({ password: 'hunter2', apiKey: 'K-123', ok: true }) });
    const masked = sanitizeBody(outer);
    expect(masked).not.toContain('hunter2');
    expect(masked).not.toContain('K-123');
    expect(masked).toContain('apiKey');
    expect(masked).toContain('true');

    const urlEncoded = encodeURIComponent(JSON.stringify({ access_token: 'SECRET', amount: 10 }));
    const maskedInner = maskValue(urlEncoded) as string;
    expect(maskedInner).not.toContain('SECRET');
    expect(maskedInner).toContain('amount');
  });

  it('JSON 본문을 마스킹하고, 길이를 넘으면 JSON 구조와 상태 키를 유지한 채 줄인다 (L-5)', () => {
    const body = JSON.stringify({ email: 'a@b.c', password: 'pw', nested: { token: 't' } });
    const sanitized = sanitizeBody(body);
    expect(sanitized).toContain('"email":"a@b.c"');
    expect(sanitized).toContain('"password":"[REDACTED]"');
    expect(sanitized).toContain('"token":"[REDACTED]"');
    expect(sanitizeBody('x'.repeat(50), 10)).toBe('xxxxxxxxxx…');
    expect(sanitizeBody('   ')).toBeNull();
    expect(sanitizeBody(undefined)).toBeNull();

    const longJson = JSON.stringify({
      status: 'PAID',
      message: '완료',
      items: Array.from({ length: 50 }, (_, i) => ({ id: i, note: 'n'.repeat(200), token: 'secret' })),
    });
    const cut = sanitizeBody(longJson, 400);
    expect(cut).not.toBeNull();
    expect(cut!.length).toBeLessThanOrEqual(400);
    const parsed = JSON.parse(cut!) as Record<string, unknown>;
    expect(parsed.status).toBe('PAID');
    expect(cut).not.toContain('secret');
  });

  it('입력 요소 민감 여부: password/email/tel 타입, data-sensitive, 이름·autocomplete 패턴', () => {
    const make = (attrs: Record<string, string>) => ({
      type: attrs.type,
      name: attrs.name,
      id: attrs.id,
      autocomplete: attrs.autocomplete,
      getAttribute: (n: string) => attrs[n] ?? null,
    });
    expect(isSensitiveInputElement(make({ type: 'password', name: 'x' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'email', name: 'x' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'tel', name: 'x' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', 'data-sensitive': 'true' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', name: 'userPassword' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', autocomplete: 'cc-number', name: 'x' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', autocomplete: 'cc-csc', name: 'x' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', autocomplete: 'one-time-code', name: 'x' }))).toBe(true);
    expect(isSensitiveInputElement(make({ type: 'text', name: 'amount', id: 'amount' }))).toBe(false);
  });

  it('콘솔 인자의 문자열·Error 메시지에서도 민감 쿼리/토큰을 마스킹한다 (H-1)', () => {
    expect(formatConsoleArgs(['결제 실패', new Error('boom'), { token: 'abc', ok: true }])).toBe(
      '결제 실패 Error: boom {"token":"[REDACTED]","ok":true}',
    );
    const masked = formatConsoleArgs(['GET /api/me?token=SECRET failed', new Error('password=hunter2')]);
    expect(masked).not.toContain('SECRET');
    expect(masked).not.toContain('hunter2');
    expect(masked).toContain('[REDACTED]');

    const text = maskSensitiveText('Authorization: Bearer eyJabc.def.ghi {"apiKey":"K-123"} otp=123456');
    expect(text).not.toContain('eyJabc');
    expect(text).not.toContain('K-123');
    expect(text).not.toContain('123456');
  });
});
