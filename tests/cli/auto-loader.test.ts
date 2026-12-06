import { describe, it, expect, afterEach, vi } from "vitest";
import { loadExternalParsers, externalParserOptions } from "../../src/cli/auto-loader.js";
import { ParserRegistry } from "../../src/parsers/registry.js";
import { packDigest } from "../../src/parsers/external/digest.js";
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("loadExternalParsers()", () => {
  const testDir = mkdtempSync(join(tmpdir(), "parism-autoloader-"));

  afterEach(() => {
    if (existsSync(testDir)) rmSync(testDir, { recursive: true });
  });

  /** 팩을 만들고 승인된 항목으로 등록한다. source는 parser.js 전체 내용이다. */
  function registerApproved(name: string, source: string): string {
    const parsersDir = join(testDir, "parsers", name);
    mkdirSync(parsersDir, { recursive: true });
    writeFileSync(join(parsersDir, "parser.js"), source);
    writeFileSync(join(testDir, "registry.json"), JSON.stringify({
      [name]: {
        path: parsersDir, addedAt: "2026-01-01T00:00:00Z", isolation: "worker",
        approved: { sha256: packDigest(parsersDir), at: "2026-01-01T00:00:00Z" },
      },
    }));
    return parsersDir;
  }

  function writeRegistry(entries: Record<string, unknown>): void {
    writeFileSync(join(testDir, "registry.json"), JSON.stringify(entries));
  }

  it("승인된 파서를 격리 실행으로 로드한다", async () => {
    registerApproved("custom", `export default { name: "custom", parse: (raw) => ({ custom: true, len: raw.length }), schema: { type: "object" }, fixtures: [] };`);

    const registry = new ParserRegistry();
    try {
      expect(await loadExternalParsers(testDir, registry)).toBe(1);
      expect(registry.parse("custom", [], "abc").parsed).toEqual({ custom: true, len: 3 });
    } finally {
      await registry.close();
    }
  });

  it("승인이 없는 항목은 경고와 함께 건너뛴다", async () => {
    const parsersDir = join(testDir, "parsers", "legacy");
    mkdirSync(parsersDir, { recursive: true });
    writeFileSync(join(parsersDir, "parser.js"), `export default { name: "legacy", parse: (raw) => ({ len: raw.length }), schema: {}, fixtures: [] };`);
    writeRegistry({ legacy: { path: parsersDir, addedAt: "2026-01-01T00:00:00Z" } });

    const warnings: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((msg: unknown) => { warnings.push(String(msg)); });
    const registry = new ParserRegistry();
    try {
      expect(await loadExternalParsers(testDir, registry)).toBe(0);
    } finally {
      spy.mockRestore();
      await registry.close();
    }
    expect(warnings.some(w => w.includes("legacy") && /not approved/.test(w))).toBe(true);
  });

  it("승인 뒤 내용이 바뀐 팩은 건너뛴다", async () => {
    const parsersDir = registerApproved("changed", `export default { name: "changed", parse: (raw) => ({ len: raw.length }), schema: {}, fixtures: [] };`);
    writeFileSync(join(parsersDir, "parser.js"), `export default { name: "changed", parse: () => ({ tampered: true }), schema: {}, fixtures: [] };`);

    const warnings: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((msg: unknown) => { warnings.push(String(msg)); });
    const registry = new ParserRegistry();
    try {
      expect(await loadExternalParsers(testDir, registry)).toBe(0);
    } finally {
      spy.mockRestore();
      await registry.close();
    }
    expect(warnings.some(w => w.includes("changed") && /changed since it was approved/.test(w))).toBe(true);
  });

  it("registry.json의 이름이 형식 밖이면 그 항목을 경고와 함께 건너뛴다", async () => {
    const parsersDir = registerApproved("valid", `export default { name: "valid", parse: (raw) => ({ len: raw.length }), schema: {}, fixtures: [] };`);
    writeRegistry({
      "valid":   { path: parsersDir, addedAt: "2026-01-01T00:00:00Z", isolation: "worker", approved: { sha256: packDigest(parsersDir), at: "2026-01-01T00:00:00Z" } },
      "../up":   { path: parsersDir, addedAt: "2026-01-01T00:00:00Z" },
      ".hidden": { path: parsersDir, addedAt: "2026-01-01T00:00:00Z" },
    });
    const warnings: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((msg: unknown) => { warnings.push(String(msg)); });

    const registry = new ParserRegistry();
    try {
      expect(await loadExternalParsers(testDir, registry)).toBe(1);
    } finally {
      spy.mockRestore();
      await registry.close();
    }
    expect(warnings.some(w => w.includes("../up") && /Invalid parser pack name/.test(w))).toBe(true);
    expect(warnings.some(w => w.includes(".hidden") && /Invalid parser pack name/.test(w))).toBe(true);
  });

  it("registry.json이 없으면 0을 반환한다", async () => {
    mkdirSync(testDir, { recursive: true });
    const registry = new ParserRegistry();
    const loaded = await loadExternalParsers(testDir, registry);
    expect(loaded).toBe(0);
  });

  it("잘못된 파서는 건너뛰고 경고를 출력한다", async () => {
    registerApproved("broken", `export const notDefault = 1;`);

    const registry = new ParserRegistry();
    const loaded = await loadExternalParsers(testDir, registry);
    expect(loaded).toBe(0);
  });

  it("기본값은 워커 격리라 팩 모듈을 서버 스레드에서 실행하지 않는다", async () => {
    registerApproved("marker", `
      globalThis.__parismMarkerLoaded = true;
      export default { name: "marker", parse: (raw) => ({ len: raw.length }), schema: {}, fixtures: [], headerLines: 1 };
    `);
    const registry = new ParserRegistry();
    try {
      expect(await loadExternalParsers(testDir, registry)).toBe(1);
      expect((globalThis as Record<string, unknown>).__parismMarkerLoaded).toBeUndefined();
      expect(registry.parse("marker", [], "head\nabcd").parsed).toEqual({ len: 9 });
      expect(registry.declaredContract("marker")?.headerLines).toBe(1);
    } finally {
      await registry.close();
    }
  });

  it("isolation=none은 더 이상 지원하지 않고 격리로 읽는다", async () => {
    registerApproved("marker", `
      globalThis.__parismMarkerLoaded = true;
      export default { name: "marker", parse: (raw) => ({ len: raw.length }), schema: {}, fixtures: [] };
    `);
    const warnings: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((msg: unknown) => { warnings.push(String(msg)); });
    const registry = new ParserRegistry();
    try {
      expect(await loadExternalParsers(testDir, registry, { isolation: "none" })).toBe(1);
      expect((globalThis as Record<string, unknown>).__parismMarkerLoaded).toBeUndefined();
      expect(registry.parse("marker", [], "abcd").parsed).toEqual({ len: 4 });
    } finally {
      spy.mockRestore();
      await registry.close();
    }
    expect(warnings.some(w => /no longer supported/.test(w))).toBe(true);
  });

  it("설정의 parsers 값을 로더 옵션으로 옮긴다", () => {
    expect(externalParserOptions({ external_isolation: "none", external_time_limit_ms: 900, external_memory_limit_mb: 64 }))
      .toEqual({ isolation: "none", timeLimitMs: 900, memoryLimitMb: 64 });
    expect(externalParserOptions(undefined)).toEqual({});
  });
});
