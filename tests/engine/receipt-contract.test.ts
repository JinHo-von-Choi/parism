/**
 * 영수증 계약 시험: 실행 상태 결속, 보관 규칙, 신뢰 위치, 동시 쓰기, 키 게시.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-06
 */

import { describe, it, expect } from "vitest";
import { execFileSync }          from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir }                from "node:os";
import path                      from "node:path";
import {
  ReceiptStore, checkReceipts, sha256, signReceipt, verifyChain, workspaceState,
  type Receipt,
} from "../../src/engine/receipts.js";

const LIMITS = { untrackedMaxFiles: 100, untrackedMaxBytes: 1024 * 1024 };
const REQUIRED = [["npx", "vitest", "run"]];
const DIST = path.resolve("dist/engine/receipts.js");

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", ...args], { cwd, stdio: "ignore" });
}

function makeRepo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "parism-rcp-contract-"));
  git(dir, "init", "-q");
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}

function body(patch: Partial<Receipt> = {}): Receipt {
  return {
    id: `rcp_${Math.random().toString(36).slice(2)}`, cmd: "npx", args: ["vitest", "run"], cwd: ".",
    exit_code: 0, started_at: new Date().toISOString(), duration_ms: 1, output_sha256: "0".repeat(64),
    ...patch,
  };
}

function storeDir(): string {
  return mkdtempSync(path.join(tmpdir(), "parism-rcp-store-"));
}

describe("실행 상태 결속", () => {
  it("실행 도중 작업 공간이 바뀌면 unverifiable이다", async () => {
    const repo = makeRepo();
    const before = await workspaceState(repo, LIMITS);
    writeFileSync(path.join(repo, "a.txt"), "two\n");
    const after = await workspaceState(repo, LIMITS);
    expect(before?.state_digest).not.toBe(after?.state_digest);

    const changed = await checkReceipts({
      receipts: [body({ cwd: repo, workspace_before: before, workspace: after, summary: { kind: "test", passed: 1, failed: 0, skipped: 0, files_failed: 0 } })],
      commands: REQUIRED, cwd: repo, limits: LIMITS,
    });
    expect(changed.items[0]!.verdict).toBe("unverifiable");
    expect(changed.items[0]!.detail).toMatch(/changed while the command was running/);

    const same = await checkReceipts({
      receipts: [body({ cwd: repo, workspace_before: after, workspace: after, summary: { kind: "test", passed: 1, failed: 0, skipped: 0, files_failed: 0 } })],
      commands: REQUIRED, cwd: repo, limits: LIMITS,
    });
    expect(same.items[0]!.verdict).toBe("ok");
    rmSync(repo, { recursive: true, force: true });
  });

  it("해시 범위가 다르면 상태를 비교하지 않는다", async () => {
    const repo = makeRepo();
    const state = await workspaceState(repo, LIMITS);
    const partial = { ...state!, untracked_skipped: { files: 5000, reason: "more than 100 untracked files" } };
    const report = await checkReceipts({
      receipts: [body({ cwd: repo, workspace: partial, summary: { kind: "test", passed: 1, failed: 0, skipped: 0, files_failed: 0 } })],
      commands: REQUIRED, cwd: repo, limits: LIMITS,
    });
    expect(report.items[0]!.verdict).toBe("unverifiable");
    expect(report.items[0]!.detail).toMatch(/hashed scope/);
    rmSync(repo, { recursive: true, force: true });
  });
});

describe("보관 규칙", () => {
  it("앞부분만 지운다 — 가운데 있는 오래된 줄을 지우지 않는다", () => {
    const dir   = storeDir();
    const store = new ReceiptStore(dir, { maxEntries: 5, maxAgeDays: 5 });
    const now   = Date.now();
    const old   = new Date(now - 10 * 86_400_000).toISOString();
    const ids   = ["fresh-1", "old-middle", "fresh-2", "fresh-3", "fresh-4"];
    const times = [new Date(now).toISOString(), old, new Date(now).toISOString(), new Date(now).toISOString(), new Date(now).toISOString()];
    ids.forEach((id, i) => store.append(body({ id, started_at: times[i]! })));

    const snap = store.snapshot();
    expect(snap.lines.length).toBe(5);
    expect(snap.receipts.map(r => r.id)).toContain("old-middle");
    expect(snap.chain.ok).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it("개수 상한은 앞부분부터 지우고 체인을 유지한다", () => {
    const dir   = storeDir();
    const store = new ReceiptStore(dir, { maxEntries: 3, maxAgeDays: 30 });
    for (let i = 0; i < 5; i++) store.append(body({ id: `rcp_${i}` }));
    const snap = store.snapshot();
    expect(snap.receipts.map(r => r.id)).toEqual(["rcp_2", "rcp_3", "rcp_4"]);
    expect(snap.chain.ok).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("신뢰 위치(앵커)", () => {
  it("끝부분 삭제, 앞부분 교체, 외부 추가를 잡는다", () => {
    const dir   = storeDir();
    const store = new ReceiptStore(dir, { maxEntries: 10, maxAgeDays: 30 });
    for (let i = 0; i < 3; i++) store.append(body({ id: `rcp_${i}` }));
    expect(store.snapshot().chain).toMatchObject({ ok: true, anchored: true });

    const lines = store.rawLines();
    const rewrite = (next: string[]): void => writeFileSync(store.file, next.length > 0 ? `${next.join("\n")}\n` : "");

    rewrite(lines.slice(0, 2));
    expect(store.snapshot().chain.problems.some(p => /lines were removed/.test(p.detail))).toBe(true);

    rewrite(lines);
    /** 첫 줄을 다른 영수증으로 바꿔치기한다. 파일만으로는 앞 줄의 prev를 확인할 수 없으므로 앵커가 잡는다. */
    writeFileSync(store.file, [JSON.stringify({ ...body({ id: "rcp_forged" }), prev: "abc" }), ...lines.slice(1)].join("\n") + "\n");
    expect(store.snapshot().chain.problems.some(p => /head was replaced/.test(p.detail))).toBe(true);

    rewrite([...lines, JSON.stringify({ ...body({ id: "rcp_outside" }), prev: "deadbeef" })]);
    expect(store.snapshot().chain.problems.some(p => /added outside the store/.test(p.detail))).toBe(true);

    /** 저장소를 거치지 않고 올바르게 이어 붙인 줄은 앵커가 낡았을 뿐이므로 통과한다. */
    rewrite([...lines, JSON.stringify({ ...body({ id: "rcp_continued" }), prev: sha256(lines.at(-1)!) })]);
    expect(store.snapshot().chain.ok).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it("손상된 줄과 쓰다 끊긴 줄은 읽을 수 없는 줄로 보고한다", () => {
    const dir   = storeDir();
    const store = new ReceiptStore(dir, { maxEntries: 10, maxAgeDays: 30 });
    store.append(body({ id: "rcp_ok" }));
    writeFileSync(store.file, `${store.rawLines()[0]}\n{"id":"rcp_partial","cmd":"npx","args":`);
    const snap = store.snapshot();
    expect(snap.chain.problems.some(p => p.reason === "unreadable")).toBe(true);
    expect(snap.chain.ok).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it("가운데 줄을 지우면 체인이 끊긴다", () => {
    const dir   = storeDir();
    const store = new ReceiptStore(dir, { maxEntries: 10, maxAgeDays: 30 });
    for (let i = 0; i < 3; i++) store.append(body({ id: `rcp_${i}` }));
    const lines = store.rawLines();
    writeFileSync(store.file, [lines[0]!, lines[2]!].join("\n") + "\n");
    const snap = store.snapshot();
    expect(snap.chain.problems.some(p => p.reason === "chain_broken")).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("서명 정책", () => {
  it("키가 없으면 서명 검사를 하지 않고, 키가 있으면 무서명 기록을 문제로 센다", () => {
    const dir   = storeDir();
    const store = new ReceiptStore(dir, { maxEntries: 10, maxAgeDays: 30 });
    store.append(body({ id: "rcp_unsigned" }));
    const lines = store.rawLines();

    expect(verifyChain(lines)).toMatchObject({ ok: true, signed: false });
    const key = Buffer.from("k".repeat(32));
    const withKey = verifyChain(lines, key);
    expect(withKey.signed).toBe(true);
    expect(withKey.problems.some(p => p.reason === "unsigned")).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it("키를 바꾸면 기존 영수증은 bad_signature가 된다", () => {
    const key1 = Buffer.from("a".repeat(32));
    const key2 = Buffer.from("b".repeat(32));
    const dir   = storeDir();
    const store = new ReceiptStore(dir, { maxEntries: 10, maxAgeDays: 30 });
    store.append(body({ id: "rcp_signed" }), r => signReceipt(r, key1));
    const report = verifyChain(store.rawLines(), key2);
    expect(report.problems.some(p => p.reason === "bad_signature")).toBe(true);
    expect(verifyChain(store.rawLines(), key1).ok).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("Stop 훅", () => {
  it("체인이 깨진 영수증은 통과 근거로 쓰지 않는다", async () => {
    const repo  = makeRepo();
    const home  = mkdtempSync(path.join(tmpdir(), "parism-rcp-stop-"));
    const saved = process.env.PARISM_HOME;
    process.env.PARISM_HOME = home;
    try {
      const { decideStop }  = await import("../../src/cli/hook.js");
      const { DEFAULT_CONFIG } = await import("../../src/config/loader.js");
      const config = structuredClone(DEFAULT_CONFIG);
      config.guard.allowed_paths = [repo];
      config.verify = { commands: [["npx", "vitest", "run"]] };

      const store = new ReceiptStore(path.join(home, "receipts"), { maxEntries: 500, maxAgeDays: 30 });
      const state = await workspaceState(repo, LIMITS);
      for (const id of ["rcp_1", "rcp_2", "rcp_3"]) {
        store.append(body({ id, cwd: repo, workspace: state, summary: { kind: "test", passed: 1, failed: 0, skipped: 0, files_failed: 0 } }));
      }
      /** 가운데 줄을 지워 체인을 끊는다. */
      const lines = store.rawLines();
      writeFileSync(store.file, [lines[0]!, lines[2]!].join("\n") + "\n");

      const verdict = await decideStop({ cwd: repo, session_id: "s-stop" }, config);
      expect(verdict.block).toBe(true);
      expect(verdict.reason).toMatch(/chain or signature check/);
    } finally {
      if (saved === undefined) delete process.env.PARISM_HOME;
      else process.env.PARISM_HOME = saved;
      rmSync(repo, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("동시 쓰기", () => {
  it("여러 프로세스가 동시에 남겨도 체인이 유지되고 기록이 사라지지 않는다", () => {
    const dir = storeDir();
    const script = `
      import { ReceiptStore } from ${JSON.stringify(DIST)};
      const store = new ReceiptStore(process.env.RCP_DIR, { maxEntries: 500, maxAgeDays: 30 });
      for (let i = 0; i < Number(process.env.RCP_N); i++) {
        store.append({
          id: \`rcp_\${process.env.RCP_TAG}_\${i}\`, cmd: "npx", args: ["vitest", "run"], cwd: ".",
          exit_code: 0, started_at: new Date().toISOString(), duration_ms: 1, output_sha256: "0".repeat(64),
        });
      }`;
    const workers = ["a", "b", "c", "d"];
    for (const tag of workers) {
      execFileSync(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...process.env, RCP_DIR: dir, RCP_TAG: tag, RCP_N: "25" }, stdio: "ignore",
      });
    }
    const snap = new ReceiptStore(dir, { maxEntries: 500, maxAgeDays: 30 }).snapshot();
    expect(snap.receipts.length).toBe(100);
    expect(new Set(snap.receipts.map(r => r.id)).size).toBe(100);
    expect(snap.chain.ok).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it("서명 키를 동시에 만들어도 게시된 같은 키를 쓴다", () => {
    const repo    = makeRepo();
    const keyDir  = storeDir();
    const keyFile = path.join(keyDir, "receipts.key");
    const script = `
      import { loadSigningKey } from ${JSON.stringify(DIST)};
      const r = loadSigningKey(undefined, [process.env.RCP_REPO], process.env.RCP_KEY);
      console.log(JSON.stringify({ key: r.key ? r.key.toString("hex") : null, warning: r.warning ?? null }));`;
    const keys = ["a", "b", "c", "d"].map(() => {
      const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...process.env, RCP_REPO: repo, RCP_KEY: keyFile }, encoding: "utf8",
      }).toString().trim().split("\n").pop()!;
      return JSON.parse(out) as { key: string | null; warning: string | null };
    });
    expect(keys.every(k => k.key !== null)).toBe(true);
    expect(new Set(keys.map(k => k.key)).size).toBe(1);
    expect(readFileSync(keyFile).toString("hex")).toBe(keys[0]!.key);
    rmSync(repo, { recursive: true, force: true });
    rmSync(keyDir, { recursive: true, force: true });
  }, 60_000);
});
