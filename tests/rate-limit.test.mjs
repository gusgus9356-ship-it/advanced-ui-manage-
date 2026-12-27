import assert from "node:assert/strict";

// rate-limit.ts는 supabase 모듈을 import하므로 순수 판정 로직만 복제 검증하지 않고
// 컴파일된 모듈에서 isLocked를 직접 가져온다.
process.env.NEXT_PUBLIC_SUPABASE_URL = "";
process.env.SUPABASE_SERVICE_ROLE_KEY = "";
const { isLocked, RATE_LIMIT_MAX_FAILURES, RATE_LIMIT_WINDOW_MS } = await import(
  "../.test-build/rate-limit.js"
);

const now = 1_000_000_000;
assert.equal(isLocked([], now), false);
assert.equal(
  isLocked(Array.from({ length: RATE_LIMIT_MAX_FAILURES - 1 }, () => now), now),
  false,
);
assert.equal(
  isLocked(Array.from({ length: RATE_LIMIT_MAX_FAILURES }, () => now), now),
  true,
);
// 창을 벗어난 실패는 세지 않는다
assert.equal(
  isLocked(
    Array.from({ length: RATE_LIMIT_MAX_FAILURES }, () => now - RATE_LIMIT_WINDOW_MS - 1),
    now,
  ),
  false,
);

console.log("rate-limit tests passed");
