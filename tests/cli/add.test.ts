import { describe, it, expect, afterEach } from "vitest";
import { addParserPack } from "../../src/cli/add.js";
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, rmSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("addParserPack()", () => {
  const testDir   = mkdtempSync(join(tmpdir(), "parism-add-"));
  const sourceDir = join(testDir, "source");
  const homeDir   = join(testDir, "home");

  afterEach(() => {
    if (existsSync(testDir)) rmSync(testDir, { recursive: true });
  });

  function writePack(dir: string, name: string, body = `parse: (raw) => ({ data: raw }), schema: { type: "object" }, fixtures: []`): string {
    const packDir = join(sourceDir, dir);
    mkdirSync(packDir, { recursive: true });
    writeFileSync(join(packDir, "parser.js"), `export default { name: ${JSON.stringify(name)}, ${body} };`);
    return packDir;
  }

  it("승인 없이는 팩을 읽지 않고 거절한다", async () => {
    const packDir = writePack("unapproved", "unapproved", `parse: (raw) => ({ data: raw }), schema: {}, fixtures: [],
      /* 최상위 코드 */ 0`);
    writeFileSync(join(packDir, "parser.js"), `
      globalThis.__parismAddTopLevel = true;
      export default { name: "unapproved", parse: (raw) => ({ data: raw }), schema: {}, fixtures: [] };
    `);

    await expect(addParserPack(packDir, homeDir)).rejects.toThrow(/not approved/);
    expect((globalThis as Record<string, unknown>).__parismAddTopLevel).toBeUndefined();
    expect(existsSync(join(homeDir, "registry.json"))).toBe(false);
  });

  it("승인하면 복사하고 registry에 실행 방식과 승인 해시를 남긴다", async () => {
    const packDir = writePack("myparser", "myparser");

    const result = await addParserPack(packDir, homeDir, { approve: true });

    expect(result.name).toBe("myparser");
    expect(result.isolation).toBe("worker");
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(join(homeDir, "parsers", "myparser", "parser.js"))).toBe(true);

    const registry = JSON.parse(readFileSync(join(homeDir, "registry.json"), "utf-8"));
    expect(registry.myparser).toMatchObject({
      path: join(homeDir, "parsers", "myparser"),
      isolation: "worker",
      approved: { sha256: result.sha256 },
    });
  });

  it("팩 이름은 워커에서 읽어 모듈 최상위 코드를 CLI 스레드에서 실행하지 않는다", async () => {
    const packDir = join(sourceDir, "marked");
    mkdirSync(packDir, { recursive: true });
    writeFileSync(join(packDir, "parser.js"), `
      globalThis.__parismAddTopLevel = true;
      export default { name: "marked", parse: (raw) => ({ data: raw }), schema: {}, fixtures: [] };
    `);

    const result = await addParserPack(packDir, homeDir, { approve: true });

    expect(result.name).toBe("marked");
    expect((globalThis as Record<string, unknown>).__parismAddTopLevel).toBeUndefined();
  });

  it("ParserPack이 아닌 기본 내보내기는 등록하지 않는다", async () => {
    const packDir = join(sourceDir, "broken");
    mkdirSync(packDir, { recursive: true });
    writeFileSync(join(packDir, "parser.js"), "export const notDefault = 1;");

    await expect(addParserPack(packDir, homeDir, { approve: true })).rejects.toThrow(/Invalid default export/);
    expect(existsSync(join(homeDir, "registry.json"))).toBe(false);
  });

  it("이름이 형식 밖인 팩은 디렉터리를 만들기 전에 거부한다", async () => {
    for (const [dir, name] of [["dots", ".."], ["empty", ""], ["proto", "__proto__"], ["nested", "a/b"], ["leading", ".hidden"], ["long", "a".repeat(65)]]) {
      writePack(dir, name);
      await expect(addParserPack(join(sourceDir, dir), homeDir, { approve: true }), name).rejects.toThrow(/Invalid parser pack name/);
    }
    expect(existsSync(homeDir)).toBe(false);
  });

  it("심볼릭 링크가 든 팩은 거절한다", async () => {
    const packDir = writePack("linked", "linked");
    symlinkSync(join(packDir, "parser.js"), join(packDir, "alias.js"));

    await expect(addParserPack(packDir, homeDir, { approve: true })).rejects.toThrow(/symbolic link/);
    expect(existsSync(join(homeDir, "registry.json"))).toBe(false);
  });

  it("parser.wasm 팩은 샌드박스 바이너리가 없으면 거절한다", async () => {
    const packDir = writePack("wasm", "wasm");
    writeFileSync(join(packDir, "parser.wasm"), "\0asm");
    const saved = process.env.PARISM_SANDBOX_BIN;
    process.env.PARISM_SANDBOX_BIN = join(testDir, "no-such-sandbox");
    try {
      await expect(addParserPack(packDir, homeDir, { approve: true })).rejects.toThrow(/sandbox binary is not available/);
    } finally {
      if (saved === undefined) delete process.env.PARISM_SANDBOX_BIN;
      else process.env.PARISM_SANDBOX_BIN = saved;
    }
    expect(existsSync(join(homeDir, "registry.json"))).toBe(false);
  });
});
