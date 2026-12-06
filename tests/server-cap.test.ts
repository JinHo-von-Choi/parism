/**
 * MCP 응답 상한 시험. 상한은 **직렬화한 응답 전체**에 걸린다 —
 * 전송 응답은 같은 내용을 `content`와 `structuredContent`에 함께 싣기 때문이다.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-06
 */

import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, fitReply } from "../src/server.js";
import { DEFAULT_CONFIG } from "../src/config/loader.js";
import { createRegistry } from "../src/parsers/index.js";

const dir = mkdtempSync(path.join(tmpdir(), "parism-cap-"));
for (let i = 0; i < 40; i++) writeFileSync(path.join(dir, `f${String(i).padStart(2, "0")}.txt`), "x".repeat(200) + "\n");

afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function connect(maxBytes: number): Promise<Client> {
  const config = structuredClone(DEFAULT_CONFIG);
  config.guard.allowed_paths = [dir];
  config.mcp = { surface: "core", max_response_bytes: maxBytes };
  const server = createServer(config, createRegistry());
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "cap-test", version: "1" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function bytes(result: unknown): number {
  return Buffer.byteLength(JSON.stringify(result), "utf8");
}

describe("fitReply()", () => {
  it("상한 안이면 그대로 돌려준다", () => {
    const result = { content: [{ type: "text" as const, text: "{\"ok\":true}" }], structuredContent: { ok: true } };
    expect(fitReply(result, 1000)).toBe(result);
  });

  it("structuredContent를 빼서 줄이고 텍스트는 남긴다", () => {
    const result = { content: [{ type: "text" as const, text: "{\"ok\":true}" }], structuredContent: { big: "x".repeat(500) } };
    const fitted = fitReply(result, 200);
    expect(fitted.structuredContent).toBeUndefined();
    expect(fitted.content[0]!.text).toBe("{\"ok\":true}");
    expect(bytes(fitted)).toBeLessThanOrEqual(200);
  });

  it("텍스트만으로 넘으면 파싱 가능한 오류 봉투로 바꾼다", () => {
    const result = { content: [{ type: "text" as const, text: "x".repeat(500) }], structuredContent: { big: "y".repeat(500) } };
    const fitted = fitReply(result, 200);
    expect(fitted.isError).toBe(true);
    const body = JSON.parse(fitted.content[0]!.text) as { ok: boolean; failure: { reason: string } };
    expect(body.ok).toBe(false);
    expect(body.failure.reason).toBe("response_too_large");
    expect(bytes(fitted)).toBeLessThanOrEqual(200);
  });

  it("isError를 유지한다", () => {
    const result = { content: [{ type: "text" as const, text: "{\"ok\":false}" }], structuredContent: { big: "x".repeat(500) }, isError: true };
    expect(fitReply(result, 200).isError).toBe(true);
  });

  it("상한이 없으면 손대지 않는다", () => {
    const result = { content: [{ type: "text" as const, text: "x".repeat(5000) }] };
    expect(fitReply(result, undefined)).toBe(result);
  });
});

describe("MCP 응답 상한", () => {
  it("run 응답이 직렬화 후 상한을 넘지 않는다", async () => {
    const client = await connect(4000);
    try {
      const result = await client.callTool({ name: "run", arguments: { command: "ls -la", cwd: dir } }) as { content: { text: string }[] };
      expect(bytes(result)).toBeLessThanOrEqual(4000);
      /** 텍스트는 기존 클라이언트의 호환 경로다 — 항상 남는다. */
      expect(result.content[0]!.text.length).toBeGreaterThan(0);
    } finally {
      await client.close();
    }
  });

  it("상한이 아주 작으면 오류 봉투로 답하고 텍스트는 파싱된다", async () => {
    const client = await connect(300);
    try {
      const result = await client.callTool({ name: "run", arguments: { command: "ls -la", cwd: dir } }) as { isError?: boolean; content: { text: string }[] };
      expect(bytes(result)).toBeLessThanOrEqual(300);
      expect(result.isError).toBe(true);
      const body = JSON.parse(result.content[0]!.text) as { failure: { reason: string } };
      expect(body.failure.reason).toBe("response_too_large");
    } finally {
      await client.close();
    }
  });

  it("query_result 응답도 상한을 넘지 않는다", async () => {
    const client = await connect(20000);
    try {
      const first = await client.callTool({ name: "run", arguments: { command: "ls -la", cwd: dir } }) as { structuredContent?: { result_id?: string }; content: { text: string }[] };
      const text  = first.content[0]!.text;
      const start = text.indexOf("\n");
      const body  = JSON.parse(text.slice(start + 1).replace(/^\n/, "")) as { result_id?: string; review?: { result_id?: string } };
      const id    = body.result_id ?? body.review?.result_id;
      if (id === undefined) return;

      const queried = await client.callTool({ name: "query_result", arguments: { result_id: id } }) as { content: { text: string }[] };
      expect(bytes(queried)).toBeLessThanOrEqual(20000);
    } finally {
      await client.close();
    }
  });
});
