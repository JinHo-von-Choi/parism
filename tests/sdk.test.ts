/**
 * `@nerdvana/parism/sdk` 시험. 실제 명령을 실행해 타입 있는 결과를 받는다.
 *
 * 작성자: 최진호
 * 작성일: 2026-11-12
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createShell } from "../src/sdk/index.js";

let repo: string;
let cfg:  string;

beforeAll(() => {
  repo = mkdtempSync(path.join(tmpdir(), "parism-sdk-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  writeFileSync(path.join(repo, "a.txt"), "a\n");
  execFileSync("git", ["add", "-A"], { cwd: repo });
  execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-qm", "first commit"], { cwd: repo });
  writeFileSync(path.join(repo, "b.txt"), "b\n");
  cfg = path.join(repo, "..", `${path.basename(repo)}.json`);
  writeFileSync(cfg, JSON.stringify({ guard: { allowed_paths: [repo] } }));
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(cfg, { force: true });
});

describe("sh", () => {
  it("git.status, git.log, ls, exec가 파싱된 값을 돌려준다", async () => {
    const sh = createShell({ configPath: cfg, cwd: repo });
    const status = await sh.git.status();
    expect(status.ok).toBe(true);
    expect(status.data?.untracked).toEqual(["b.txt"]);

    const log = await sh.git.log({ n: 5 });
    expect(log.data?.commits[0]).toMatchObject({ message: "first commit", author: "t" });

    const ls = await sh.ls(".", { where: [{ field: "type", op: "eq", value: "file" }], select: ["name"] });
    expect(ls.data?.entries.map(e => e.name).sort()).toEqual(["a.txt", "b.txt"]);

    const piped = await sh.exec<{ count: number }>("git log --oneline | wc -l");
    expect(piped.data?.count).toBe(1);
  });

  it("가드 거절은 예외가 아니라 실패 결과다", async () => {
    const sh = createShell({ configPath: cfg, cwd: repo });
    const r  = await sh.exec("rm -rf a.txt");
    expect(r.ok).toBe(false);
    expect(r.failure?.kind).toBe("guard");
  });

  it("인자 배열 실행과 diff·branch가 파싱된 값을 돌려준다", async () => {
    const sh = createShell({ configPath: cfg, cwd: repo });
    const log = await sh.run<{ commits: { message: string }[] }>("git", ["log", "--format=%H%x09%an%x09%aI%x09%s", "-n", "1"]);
    expect(log.data?.commits[0]?.message).toBe("first commit");

    writeFileSync(path.join(repo, "a.txt"), "changed\n");
    const diff = await sh.git.diff();
    expect(diff.ok).toBe(true);
    expect(diff.data?.files.map(f => f.path)).toContain("a.txt");
    writeFileSync(path.join(repo, "a.txt"), "a\n");

    const branch = await sh.git.branch();
    expect(branch.ok).toBe(true);
    expect(Array.isArray(branch.data?.branches)).toBe(true);
  });

  it("ps와 df가 행 배열을 돌려준다", async () => {
    const sh = createShell({ configPath: cfg, cwd: repo });
    const ps = await sh.ps({ limit: 3, select: ["pid"] });
    expect(ps.ok).toBe(true);
    expect(Array.isArray(ps.data?.processes)).toBe(true);

    const df = await sh.df({ limit: 2 });
    expect(df.ok).toBe(true);
    expect(Array.isArray(df.data?.filesystems)).toBe(true);
  });

  it("보관된 결과를 query로 다시 읽는다", async () => {
    const many = path.join(repo, "many");
    mkdirSync(many, { recursive: true });
    for (let i = 0; i < 150; i++) writeFileSync(path.join(many, `f${String(i).padStart(3, "0")}.txt`), "x\n");
    const sh = createShell({ configPath: cfg, cwd: repo });

    const ls = await sh.ls("many");
    expect(ls.ok).toBe(true);
    expect(ls.result_id).toBeDefined();
    const id = ls.result_id!;

    const page = await sh.query(id, { limit: 3, select: ["name"] });
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.result_id).toBe(id);
    /** 투영한 결과는 값으로 돌아온다. 행 배열이면 3행이다. */
    const rows = Array.isArray(page.value) ? page.value : (page.value as { entries?: unknown[] })?.entries;
    expect(Array.isArray(rows)).toBe(true);
    expect(rows?.length).toBe(3);
  });

  it("include_raw를 주면 원문을 함께 돌려준다", async () => {
    const sh = createShell({ configPath: cfg, cwd: repo });
    const r  = await sh.exec("git status --porcelain", { include_raw: true });
    expect(r.ok).toBe(true);
    expect(r.stdout.length).toBeGreaterThan(0);
  });

  it("실행 실패는 실패 결과와 stderr를 돌려준다", async () => {
    const sh = createShell({ configPath: cfg, cwd: repo });
    const r  = await sh.exec("ls /nonexistent-parism-dir");
    expect(r.ok).toBe(false);
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr.length).toBeGreaterThan(0);
  });

  it("허용되지 않은 러너와 없는 도구는 실패 결과다", async () => {
    const sh = createShell({ configPath: cfg, cwd: repo });
    /** npx는 기본 허용 목록에 없다. */
    const vitest = await sh.vitest.run();
    expect(vitest.ok).toBe(false);
    expect(vitest.failure?.kind).toBe("guard");

    const tsc = await sh.tsc.check({ args: ["--pretty", "false"] });
    expect(tsc.ok).toBe(false);

    const eslint = await sh.eslint.lint(["src"]);
    expect(eslint.ok).toBe(false);

    /** docker가 없으면 실행 실패, 있으면 파싱 결과다. 어느 쪽이든 예외가 아니다. */
    const docker = await sh.docker.ps();
    expect(typeof docker.ok).toBe("boolean");

    const cargo = await sh.cargo.test();
    expect(typeof cargo.ok).toBe("boolean");
  });
});
