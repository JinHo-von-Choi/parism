/**
 * 파일 잠금. 읽기·수정·쓰기 전체를 직렬화한다.
 *
 * 잠금 파일을 `wx`로 만들어 잡고, 끝나면 지운다. 낡은 잠금(기본 5초 초과)은 가져온다.
 * 기다리는 동안에는 이벤트 루프를 막는다 — 호출자가 동기 API이기 때문이다.
 */

import { closeSync, openSync, statSync, unlinkSync } from "node:fs";

/** 이 시간이 넘게 남은 잠금은 낡은 것으로 보고 가져온다. */
export const LOCK_STALE_MS = 5_000;
/** 잠금을 기다리는 최대 시간. */
export const LOCK_WAIT_MS = 2_000;

const SLEEP_SLOT = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));

function sleepSync(ms: number): void {
  Atomics.wait(SLEEP_SLOT, 0, 0, ms);
}

/** 잠금을 잡고 fn을 실행한 뒤 놓는다. 잠금을 잡지 못하면 예외를 던진다. */
export function withFileLock<T>(lockFile: string, fn: () => T): T {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lockFile, "wx", 0o600));
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      try {
        if (Date.now() - statSync(lockFile).mtimeMs > LOCK_STALE_MS) { unlinkSync(lockFile); continue; }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) throw new Error(`${lockFile} is locked by another process`, { cause: err });
      sleepSync(5);
    }
  }
  try {
    return fn();
  } finally {
    try { unlinkSync(lockFile); } catch { /** 이미 없다. */ }
  }
}
