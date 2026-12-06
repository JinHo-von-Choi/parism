/**
 * 두 프로토콜 시대(2025-era, 2026-07-28) 통신 시험.
 *
 * - 2025-era: 메모리 전송(`InMemoryTransport`)으로 `initialize` 핸드셰이크를 거친다.
 * - 2026-07-28: `createMcpHandler`를 fetch로 직접 두드려 `server/discover`와 `tools/call`을 확인한다.
 * - stdio: `serveStdio`가 두 시대의开场를 모두 받는지 자식 프로세스로 확인한다.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-06
 */

import { describe, it, expect, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { InMemoryTransport, createMcpHandler } from "@modelcontextprotocol/server";
import { createServer } from "../src/server.js";
import { DEFAULT_CONFIG } from "../src/config/loader.js";
import { createRegistry } from "../src/parsers/index.js";

const dir = mkdtempSync(path.join(tmpdir(), "parism-eras-"));
writeFileSync(path.join(dir, "a.txt"), "a\n");

afterAll(() => rmSync(dir, { recursive: true, force: true }));

function config(): ReturnType<typeof structuredClone> {
  const c = structuredClone(DEFAULT_CONFIG);
  c.guard.allowed_paths = [dir];
  c.mcp = { surface: "core", max_response_bytes: 40_000 };
  return c;
}

describe("2025-era (initialize)", () => {
  it("메모리 전송으로 도구 목록과 run을 호출한다", async () => {
    const server = createServer(config() as never, createRegistry());
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "legacy", version: "1" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    try {
      const tools = await client.listTools();
      expect(tools.tools.map(t => t.name).sort()).toEqual(["describe", "query_result", "run"]);
      const result = await client.callTool({ name: "run", arguments: { command: "ls -la", cwd: dir } }) as { content: { text: string }[] };
      expect(result.content[0]!.text).toContain("[cwd] ");
    } finally {
      await client.close();
    }
  });
});

describe("2026-07-28 (server/discover)", () => {
  it("createMcpHandler를 fetch로 두드려 discover와 tools/call을 확인한다", async () => {
    const handler = createMcpHandler(() => createServer(config() as never, createRegistry()));
    const transport = new StreamableHTTPClientTransport(new URL("http://test.local/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    });
    const client = new Client({ name: "modern", version: "1" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
    await client.connect(transport);
    try {
      const tools = await client.listTools();
      expect(tools.tools.map(t => t.name).sort()).toEqual(["describe", "query_result", "run"]);

      const result = await client.callTool({ name: "run", arguments: { command: "ls -la", cwd: dir } }) as { content: { text: string }[] };
      expect(result.content[0]!.text).toContain("[cwd] ");
    } finally {
      await client.close();
    }
  });
});

describe("stdio (serveStdio)", () => {
  /** 자식 프로세스를 띄워 한 요청을 보내고 그 id의 응답을 기다린다. */
  async function ask(message: Record<string, unknown>): Promise<Record<string, unknown>> {
    const child = spawn(process.execPath, [path.resolve("dist/index.js")], {
      env: { ...process.env, PARISM_ALLOWED_PATHS: dir },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const lines: string[] = [];
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => { for (const line of String(chunk).split("\n")) if (line.trim() !== "") lines.push(line); });
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`);
      const deadline = Date.now() + 15_000;
      for (;;) {
        const hit = lines.map(l => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return undefined; } })
          .find(m => m !== undefined && m.id === message.id);
        if (hit) return hit;
        if (Date.now() > deadline) throw new Error(`no response for id ${message.id}: ${lines.join(" | ")}`);
        await new Promise(r => setTimeout(r, 50));
      }
    } finally {
      child.stdin.end();
      child.kill("SIGTERM");
    }
  }

  it("2025-era initialize를 받는다", async () => {
    const legacy = await ask({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy", version: "1" } },
    });
    expect((legacy.result as { protocolVersion?: string } | undefined)?.protocolVersion).toBeDefined();
  }, 30_000);

  it("2025-era 연결은 2026 판본 봉투로도 Tasks 핸들을 받지 않는다", async () => {
    const child = spawn(process.execPath, [path.resolve("dist/index.js")], {
      env: { ...process.env, PARISM_ALLOWED_PATHS: dir },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const lines: string[] = [];
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => { for (const line of String(chunk).split("\n")) if (line.trim() !== "") lines.push(line); });
    const wait = async (id: number): Promise<Record<string, unknown>> => {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const hit = lines.map(l => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return undefined; } })
          .find(m => m !== undefined && m.id === id);
        if (hit) return hit;
        if (Date.now() > deadline) throw new Error(`no response for id ${id}: ${lines.join(" | ")}`);
        await new Promise(r => setTimeout(r, 50));
      }
    };
    const spoofedMeta = {
      "io.modelcontextprotocol/protocolVersion":    "2026-07-28",
      "io.modelcontextprotocol/clientInfo":         { name: "legacy", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": { extensions: { "io.modelcontextprotocol/tasks": {} } },
    };
    try {
      child.stdin.write(`${JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy", version: "1" } },
      })}\n`);
      await wait(1);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      child.stdin.write(`${JSON.stringify({
        jsonrpc: "2.0", id: 2, method: "tools/call",
        params: {
          name:      "run",
          arguments: { command: "ls -la", cwd: dir, mode: "task", options: { contract_version: "next" } },
          _meta:     spoofedMeta,
        },
      })}\n`);
      const started = await wait(2);
      const result  = started.result as { taskId?: string; content?: { text?: string }[] } | undefined;
      expect(result?.taskId).toBeUndefined();
      expect(result?.content?.[0]?.text ?? "").toContain("task_id");

      child.stdin.write(`${JSON.stringify({
        jsonrpc: "2.0", id: 3, method: "tasks/get",
        params: { taskId: "task_unknown", _meta: spoofedMeta },
      })}\n`);
      const got = await wait(3);
      expect((got.error as { code?: number } | undefined)?.code).toBe(-32021);
    } finally {
      child.stdin.end();
      child.kill("SIGTERM");
    }
  }, 30_000);

  it("2026-07-28 server/discover를 받는다", async () => {
    const modern = await ask({
      jsonrpc: "2.0", id: 2, method: "server/discover",
      params: { _meta: {
        "io.modelcontextprotocol/protocolVersion":     "2026-07-28",
        "io.modelcontextprotocol/clientInfo":          { name: "modern", version: "1" },
        "io.modelcontextprotocol/clientCapabilities":  {},
      } },
    });
    expect(modern.error).toBeUndefined();
    expect(modern.result).toBeDefined();
  }, 30_000);
});
