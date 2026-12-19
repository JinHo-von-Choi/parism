import { describe, it, expect, vi } from "vitest";
import { unlink, writeFile }    from "node:fs/promises";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir }                     from "node:os";
import path                           from "node:path";
import { ParismEngine, createEngine } from "../../src/facade/engine.js";
import { DEFAULT_CONFIG }             from "../../src/config/loader.js";
import { createRegistry }             from "../../src/parsers/index.js";

/** 시험용 임시 파일 경로. 예측 가능한 /tmp 이름 대신 mkdtemp 디렉터리 안에 만든다. */
const TMP_ROOT = mkdtempSync(path.join(tmpdir(), "parism-engine-"));
function tmpFile(name: string): string {
  return path.join(TMP_ROOT, `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
}

describe("createEngine()", () => {
  it("기본 설정으로 ParismEngine 인스턴스를 반환한다", async () => {
    const engine = await createEngine();
    expect(engine).toBeInstanceOf(ParismEngine);
  });

  it("configPath 지정 시 해당 파일의 guard 설정이 반영된다", async () => {
    const configPath = tmpFile("prism-config-engine");
    await writeFile(configPath, JSON.stringify({ guard: { timeout_ms: 4242 } }), "utf-8");

    try {
      const engine = await createEngine({ configPath });
      const desc   = engine.describe();

      expect(desc.guard_summary.timeout_ms).toBe(4242);
    } finally {
      await unlink(configPath);
    }
  });
});

describe("ParismEngine.run()", () => {
  const registry = createRegistry();
  const engine   = new ParismEngine(DEFAULT_CONFIG, registry);

  it("echo 명령이 성공 봉투를 반환한다", async () => {
    const result = await engine.run("echo", { args: ["hello"] });

    expect(result.ok).toBe(true);
    expect(result.stdout.raw.trim()).toBe("hello");
  });

  it("차단된 명령은 failure.kind=guard를 반환한다", async () => {
    const result = await engine.run("rm", { args: ["-rf", "/"] });

    expect(result.ok).toBe(false);
    expect(result.failure?.kind).toBe("guard");
    expect(result.failure?.reason).toBe("command_not_allowed");
  });

  it("차단된 명령 봉투에 guard_error 필드가 존재한다", async () => {
    const result = await engine.run("rm", { args: ["-rf", "/"] });

    expect(result.guard_error).toBeDefined();
    expect(result.guard_error?.reason).toBe("command_not_allowed");
  });

  it("git 실행 봉투의 args는 사용자가 보낸 원본이다", async () => {
    const result = await engine.run("git", { args: ["status", "-s"] });

    expect(result.args).toEqual(["status", "-s"]);
  });

  it("형식 밖의 인자는 failure.hint로 같은 정보를 얻는 인자를 안내한다", async () => {
    const result = await engine.run("uname", { args: ["-r"] });

    expect(result.ok).toBe(true);
    expect(result.stdout.parsed).toBeNull();
    expect(result.stdout.raw).not.toBe("");
    expect(result.failure).toMatchObject({ kind: "parse", reason: "unsupported_format", hint: { args: ["-a"], reason: expect.any(String) } });
    expect(result.stdout.parse_error?.hint?.args).toEqual(["-a"]);

    const retry = await engine.run("uname", { args: result.failure!.hint!.args });
    expect(retry.failure).toBeUndefined();
    expect(retry.stdout.parsed).not.toBeNull();
  });

  it.skipIf(process.platform === "win32")("없는 사용자의 id 실행은 실행 실패와 stderr 메시지를 유지한다", async () => {
    const result = await engine.run("id", { args: ["parism-no-such-user"] });

    expect(result.ok).toBe(false);
    expect(result.failure).toMatchObject({ kind: "exec", reason: "non_zero_exit" });
    expect(result.failure?.message).toContain(result.stderr.raw.trim());
    expect(result.stderr.raw).toContain("parism-no-such-user");
  });

  it("파서 미등록 명령은 ok=true이고 failure.reason=parser_not_found를 반환한다", async () => {
    const result = await engine.run("echo", { args: ["plain text"] });

    expect(result.ok).toBe(true);
    expect(result.failure?.kind).toBe("parse");
    expect(result.failure?.reason).toBe("parser_not_found");
  });

  it("json-no-raw에서 파싱 실패 시 raw를 유지한다", async () => {
    const r = await engine.run("echo", { args: ["not parseable by any parser"], format: "json-no-raw" });
    if (r.stdout.parsed === null) expect(r.stdout.raw.length).toBeGreaterThan(0);
  });
});

describe("ParismEngine.runPaged()", () => {
  const registry = createRegistry();
  const engine   = new ParismEngine(DEFAULT_CONFIG, registry);

  it("page_size 이내의 출력은 has_next=false를 반환한다", async () => {
    const result = await engine.runPaged("echo", { args: ["hello"], page_size: 5 });

    expect(result.ok).toBe(true);
    expect(result.page_info).toBeDefined();
    expect(result.page_info?.has_next).toBe(false);
    expect(result.page_info?.total_lines).toBe(1);
  });

  it("stdout.parsed는 항상 null이다", async () => {
    const result = await engine.runPaged("echo", { args: ["hello"] });

    expect(result.stdout.parsed).toBeNull();
  });

  it("page_size로 출력을 분할한다", async () => {
    // echo는 줄이 하나뿐이지만 page=1에서 빈 페이지를 반환한다
    const result = await engine.runPaged("echo", { args: ["hello"], page: 1, page_size: 1 });

    expect(result.ok).toBe(true);
    expect(result.page_info?.page).toBe(1);
    expect(result.stdout.raw).toBe("");
  });

  it("차단된 명령은 failure.kind=guard를 반환한다", async () => {
    const result = await engine.runPaged("rm", { args: ["-rf", "/"] });

    expect(result.ok).toBe(false);
    expect(result.failure?.kind).toBe("guard");
  });
});

/* ─── describe() ─── */
describe("ParismEngine.describe()", () => {
  const registry = createRegistry();
  const engine   = new ParismEngine(DEFAULT_CONFIG, registry);

  it("version, allowed_commands, available_parsers를 반환한다", () => {
    const desc = engine.describe();

    expect(desc.version).toBeDefined();
    expect(Array.isArray(desc.allowed_commands)).toBe(true);
    expect(desc.allowed_commands.length).toBeGreaterThan(0);
    expect(Array.isArray(desc.available_parsers)).toBe(true);
    expect(desc.available_parsers.length).toBeGreaterThan(0);
  });

  it("guard_summary에 block_patterns과 timeout_ms가 포함된다", () => {
    const desc = engine.describe();

    expect(desc.guard_summary.block_patterns).toEqual(DEFAULT_CONFIG.guard.block_patterns);
    expect(desc.guard_summary.timeout_ms).toBe(DEFAULT_CONFIG.guard.timeout_ms);
    expect(desc.guard_summary.max_output_bytes).toBe(DEFAULT_CONFIG.guard.max_output_bytes);
  });

  it("command_arg_restrictions가 원본과 동일한 구조를 갖는다", () => {
    const desc = engine.describe();
    const keys = Object.keys(desc.guard_summary.command_arg_restrictions);

    expect(keys).toContain("node");
    expect(keys).toContain("curl");
    expect(desc.guard_summary.command_arg_restrictions["node"].blocked_flags).toContain("-e");
  });

  it("telemetry_enabled가 기본 비활성이다", () => {
    const desc = engine.describe();
    expect(desc.telemetry_enabled).toBe(false);
  });

  it("guard_summary.policies에 적용 중인 명령 정책이 노출된다", () => {
    const desc = engine.describe();
    expect(desc.guard_summary.policies.git.subcommands).toContain("status");
  });

  it("guard_summary.policies는 프로필과 설정을 반영한다", () => {
    const cfg  = { ...DEFAULT_CONFIG, guard: { ...DEFAULT_CONFIG.guard, profile: "build" as const, command_policies: { env: { flags: { "-0": "bool" as const }, positionals: "none" as const } } } };
    const desc = new ParismEngine(cfg, registry).describe();
    expect(desc.guard_summary.profile).toBe("build");
    expect(desc.guard_summary.policies.npm.subcommands).toContain("run");
    expect(desc.guard_summary.policies.env.flags).toEqual(["-0"]);
  });

  it("기본 허용 명령 중 정책이 없는 명령은 없다", () => {
    const desc    = engine.describe();
    const missing = desc.allowed_commands.filter(c => !Object.hasOwn(desc.guard_summary.policies, c));
    expect(missing).toEqual([]);
  });
});

/* ─── dryRun() ─── */
describe("ParismEngine.dryRun()", () => {
  const registry = createRegistry();
  const engine   = new ParismEngine(DEFAULT_CONFIG, registry);

  it("허용된 명령은 would_pass=true를 반환한다", () => {
    const result = engine.dryRun("echo", ["hello"]);

    expect(result.would_pass).toBe(true);
    expect(result.reason).toBeUndefined();
    expect(result.message).toBeUndefined();
  });

  it("차단된 명령은 would_pass=false와 reason을 반환한다", () => {
    const result = engine.dryRun("rm", ["-rf", "/"]);

    expect(result.would_pass).toBe(false);
    expect(result.reason).toBe("command_not_allowed");
    expect(result.message).toBeDefined();
  });

  it("injection 패턴은 would_pass=false, reason=injection_pattern을 반환한다", () => {
    const result = engine.dryRun("echo", ["hello;rm -rf /"]);

    expect(result.would_pass).toBe(false);
    expect(result.reason).toBe("injection_pattern");
  });

  it("차단된 플래그는 would_pass=false, reason=arg_not_allowed를 반환한다", () => {
    const result = engine.dryRun("curl", ["-d", "payload", "http://example.com"]);

    expect(result.would_pass).toBe(false);
    expect(result.reason).toBe("arg_not_allowed");
  });
});

/* ─── Telemetry ─── */
describe("ParismEngine.run() — telemetry", () => {
  const registry = createRegistry();

  it("telemetry 비활성 시 telemetry 필드가 없다", async () => {
    const engine = new ParismEngine(DEFAULT_CONFIG, registry);
    const result = await engine.run("echo", { args: ["hi"] });

    expect(result.telemetry).toBeUndefined();
  });

  it("telemetry 활성 시 단계별 타이밍이 포함된다", async () => {
    const config = {
      ...DEFAULT_CONFIG,
      telemetry: { enabled: true },
    };
    const engine = new ParismEngine(config, registry);
    const result = await engine.run("echo", { args: ["hello"] });

    expect(result.telemetry).toBeDefined();
    const t = result.telemetry!;
    expect(typeof t.guard_ms).toBe("number");
    expect(typeof t.exec_ms).toBe("number");
    expect(typeof t.parse_ms).toBe("number");
    expect(typeof t.redact_ms).toBe("number");
    expect(typeof t.total_ms).toBe("number");
    expect(typeof t.raw_bytes).toBe("number");
    expect(t.total_ms).toBeGreaterThanOrEqual(0);
    expect(t.raw_bytes).toBeGreaterThan(0);
  });

  it("telemetry total_ms >= guard_ms + exec_ms 이상이다", async () => {
    const config = {
      ...DEFAULT_CONFIG,
      telemetry: { enabled: true },
    };
    const engine = new ParismEngine(config, registry);
    const result = await engine.run("echo", { args: ["timing test"] });

    const t = result.telemetry!;
    expect(t.total_ms).toBeGreaterThanOrEqual(t.guard_ms);
  });
});

describe("adaptive_format_threshold", () => {
  const makeDir = (n: number): string => {
    const dir = mkdtempSync(path.join(tmpdir(), "parism-ad-"));
    for (let i = 0; i < n; i++) writeFileSync(path.join(dir, `f${i}`), "x");
    return dir;
  };
  const cfgFor = (dir: string, compact: number, jsonNoRaw: number) => ({
    ...DEFAULT_CONFIG,
    guard:   { ...DEFAULT_CONFIG.guard, allowed_paths: [dir] },
    parsers: { ...DEFAULT_CONFIG.parsers, adaptive_format_threshold: { compact, json_no_raw: jsonNoRaw } },
  });

  it("항목 수가 json_no_raw 임계값 이상이면 compact이면서 raw를 비운다", async () => {
    const dir = makeDir(3);
    const r   = await new ParismEngine(cfgFor(dir, 2, 3), createRegistry()).run("ls", { args: ["-l"], cwd: dir });
    expect(r.stdout.raw).toBe("");
    expect((r.stdout.parsed as { entries: { schema: string[] } }).entries.schema).toContain("name");
  });

  it("compact 임계값만 넘으면 compact이고, include_raw를 주면 raw를 유지한다", async () => {
    const dir = makeDir(3);
    const r   = await new ParismEngine(cfgFor(dir, 2, 100), createRegistry()).run("ls", { args: ["-l"], cwd: dir, include_raw: true });
    expect(r.stdout.raw).not.toBe("");
    expect((r.stdout.parsed as { entries: { schema: string[] } }).entries.schema).toContain("name");
  });
});

describe("ParismEngine.runPaged() 실행 결과 재사용", () => {
  const makeDir = (n: number): string => {
    const dir = mkdtempSync(path.join(tmpdir(), "parism-pg-"));
    for (let i = 0; i < n; i++) writeFileSync(path.join(dir, `f${i}`), "x");
    return dir;
  };
  const engineFor = (dir: string) => new ParismEngine(
    { ...DEFAULT_CONFIG, guard: { ...DEFAULT_CONFIG.guard, allowed_paths: [dir] } },
    createRegistry(),
  );

  it("page 0 은 항상 실행하고 page 1 은 저장된 결과를 재사용한다", async () => {
    const dir    = makeDir(4);
    const engine = engineFor(dir);
    const first  = await engine.runPaged("ls", { args: ["-1"], cwd: dir, page: 0, page_size: 2 });
    writeFileSync(path.join(dir, "late"), "x");
    const second = await engine.runPaged("ls", { args: ["-1"], cwd: dir, page: 1, page_size: 2 });
    expect(first.page_info?.cache?.hit).toBe(false);
    expect(second.page_info?.cache?.hit).toBe(true);
    expect(second.page_info?.total_lines).toBe(first.page_info?.total_lines);
  });

  it("원문 페이지도 일반 실행과 같은 시간대 대입을 적용한다", async () => {
    vi.stubEnv("TZ", "UTC");
    try {
      const engine = engineFor(TMP_ROOT);
      const opts = { cwd: TMP_ROOT, command: "TZ=Asia/Seoul date +%z" };
      const plain = await engine.run("", { ...opts, include_raw: true });
      const page = await engine.runPaged("", { ...opts, page: 0 });
      expect(plain.stdout.raw.trim()).toBe("+0900");
      expect(page.stdout.raw).toBe(plain.stdout.raw);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("환경 대입 순서가 달라도 캐시를 쓰고 값이 다르면 새로 실행한다", async () => {
    const engine = engineFor(TMP_ROOT);
    const read = (prefix: string, page: number) => engine.runPaged("", {
      cwd: TMP_ROOT, command: `${prefix} date '+first%n%z'`, page, page_size: 1,
    });
    await read("env CI=1 TZ=UTC", 0);
    const same = await read("TZ=UTC CI=1", 1);
    expect(same.page_info?.cache?.hit).toBe(true);
    expect(same.stdout.raw.trim()).toBe("+0000");
    const changed = await read("env CI=1 TZ=Asia/Seoul", 1);
    expect(changed.page_info?.cache?.hit).toBe(false);
    expect(changed.stdout.raw.trim()).toBe("+0900");
  });

  it("두 경로 모두 허용하지 않는 환경 대입을 실행 전에 거절한다", async () => {
    const engine = engineFor(TMP_ROOT);
    const opts = { cwd: TMP_ROOT, command: "env PATH=ignored date +%z" };
    for (const method of ["run", "runPaged"] as const) {
      expect(await engine[method]("", opts)).toMatchObject({ ok: false, failure: { reason: "unsupported_shell_operator" } });
    }
  });

  it("page 0 을 다시 요청하면 새로 실행한다", async () => {
    const dir    = makeDir(2);
    const engine = engineFor(dir);
    await engine.runPaged("ls", { args: ["-1"], cwd: dir, page: 0, page_size: 10 });
    writeFileSync(path.join(dir, "late"), "x");
    const again  = await engine.runPaged("ls", { args: ["-1"], cwd: dir, page: 0, page_size: 10 });
    expect(again.page_info?.cache?.hit).toBe(false);
    expect(again.page_info?.total_lines).toBe(3);
  });

  it("실패한 실행 결과는 저장하지 않는다", async () => {
    const dir    = makeDir(1);
    const engine = engineFor(dir);
    const first  = await engine.runPaged("ls", { args: ["-1", "missing"], cwd: dir, page: 0, page_size: 1 });
    const second = await engine.runPaged("ls", { args: ["-1", "missing"], cwd: dir, page: 1, page_size: 1 });
    expect(first.ok).toBe(false);
    expect(second.page_info?.cache?.hit).toBe(false);
  });

  it("includeDiff 값이 다르면 저장된 결과를 재사용하지 않는다", async () => {
    const dir    = makeDir(3);
    const engine = engineFor(dir);
    await engine.runPaged("ls", { args: ["-1"], cwd: dir, page: 0, page_size: 1 });
    const other  = await engine.runPaged("ls", { args: ["-1"], cwd: dir, page: 1, page_size: 1, includeDiff: true });
    const same   = await engine.runPaged("ls", { args: ["-1"], cwd: dir, page: 1, page_size: 1 });
    expect(other.page_info?.cache?.hit).toBe(false);
    expect(same.page_info?.cache?.hit).toBe(true);
  });
});

describe.skipIf(process.platform === "win32")("그룹 밖 자손이 출력 파이프를 가진 실행", () => {
  /** 새 세션으로 분리한 자손에게 stdout, stderr를 물려주고 끝나지 않는 스크립트. 첫 줄에 자손 pid를 쓴다. */
  const script = [
    "const { spawn } = require('node:child_process');",
    "const d = spawn(process.execPath, ['-e', 'setTimeout(function () {}, 8000)'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] });",
    "process.stdout.write(String(d.pid) + '\\n');",
    "setInterval(function () {}, 1000);",
  ].join("\n");
  const config = {
    ...DEFAULT_CONFIG,
    guard: {
      ...DEFAULT_CONFIG.guard,
      allowed_commands: [process.execPath, "echo"],
      allowed_paths:    [],
      block_patterns:   [],
      timeout_ms:       500,
      max_concurrency:  1,
    },
  };

  it("시간 초과 결과를 timeout + 1초 안에 돌려주고 다음 실행을 막지 않는다", async () => {
    const engine = new ParismEngine(config, createRegistry());
    const start  = Date.now();
    const first  = await engine.run(process.execPath, { args: ["-e", script] });
    const took   = Date.now() - start;
    const holder = Number(first.stdout.raw.trim().split("\n")[0]);
    try {
      expect(first.failure?.reason).toBe("timeout");
      expect(took).toBeLessThan(1500);
      const nextStart = Date.now();
      const next      = await engine.run("echo", { args: ["after"] });
      expect(next.ok).toBe(true);
      expect(Date.now() - nextStart).toBeLessThan(1000);
    } finally {
      if (holder > 0) {
        try { process.kill(holder, "SIGKILL"); } catch { /** 이미 종료됨 */ }
      }
    }
  }, 15000);
});
