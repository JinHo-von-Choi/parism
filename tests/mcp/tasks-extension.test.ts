/**
 * 공식 Tasks 확장(io.modelcontextprotocol/tasks) 통신 시험.
 *
 * SDK 클라이언트는 resultType: "task" 결과를 받을 수 없고 2026-07-28 시대에 tasks/* 를 보내지 못한다.
 * 그래서 createMcpHandler에 JSON-RPC 요청을 그대로 보내고 원본 응답을 읽는다.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-06
 */

import { describe, it, expect, afterAll } from "vitest";
import { createServer as createHttpServer } from "node:http";
import { mkdtempSync, rmSync }                from "node:fs";
import { tmpdir }                             from "node:os";
import path                                   from "node:path";
import { createMcpHandler }                   from "@modelcontextprotocol/server";
import { createServer }                       from "../../src/server.js";
import { DEFAULT_CONFIG }                     from "../../src/config/loader.js";
import { createRegistry }                     from "../../src/parsers/index.js";

const EXTENSION = "io.modelcontextprotocol/tasks";

const dir = mkdtempSync(path.join(tmpdir(), "parism-tasks-"));

/** 늦게 응답하는 로컬 서버. 태스크가 실행 중인 상태를 관찰하는 데 쓴다. */
const slow = createHttpServer((req, res) => {
  const timer = setTimeout(() => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
  }, req.url === "/hang" ? 30_000 : 2_000);
  res.on("close", () => clearTimeout(timer));
});
await new Promise<void>(resolve => slow.listen(0, "127.0.0.1", resolve));
const port = (slow.address() as { port: number }).port;

afterAll(() => {
  slow.closeAllConnections();
  slow.close();
  rmSync(dir, { recursive: true, force: true });
});

function config(): ReturnType<typeof structuredClone> {
  const c = structuredClone(DEFAULT_CONFIG);
  c.guard.allowed_paths = [dir];
  c.mcp = { surface: "core", max_response_bytes: 40_000 };
  return c;
}

const server  = createServer(config() as never, createRegistry());
const handler = createMcpHandler(() => server);

interface RpcResponse {
  result?: Record<string, unknown>;
  error?:  { code: number; message: string };
}

let nextId = 1;

/** 요청별 봉투. declare가 true면 이 요청에 확장 능력을 실는다. */
function envelope(declare: boolean): Record<string, unknown> {
  return {
    "io.modelcontextprotocol/protocolVersion":    "2026-07-28",
    "io.modelcontextprotocol/clientInfo":         { name: "tasks-test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": declare ? { extensions: { [EXTENSION]: {} } } : {},
  };
}

async function rpc(
  method: string,
  params: Record<string, unknown>,
  options: { declare?: boolean; name?: string; legacy?: boolean } = {},
): Promise<RpcResponse> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept:         "application/json, text/event-stream",
    "mcp-method":   method,
  };
  let body = params;
  if (options.legacy !== true) {
    headers["mcp-protocol-version"] = "2026-07-28";
    body = { ...params, _meta: envelope(options.declare === true) };
  }
  if (options.name !== undefined) headers["mcp-name"] = options.name;

  const response = await handler.fetch(new Request("http://test.local/mcp", {
    method: "POST",
    headers,
    body:   JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params: body }),
  }));
  const text  = await response.text();
  const lines = text.split("\n").filter(line => line.startsWith("data: ")).map(line => line.slice(6));
  return JSON.parse(lines.length > 0 ? lines.join("") : text) as RpcResponse;
}

/** run(mode: "task")로 명령을 시작한다. */
async function startTask(url: string, declare: boolean): Promise<RpcResponse> {
  return rpc("tools/call", {
    name:      "run",
    arguments: {
      command: `curl -s http://127.0.0.1:${port}${url}`,
      cwd:     dir,
      mode:    "task",
      options: { contract_version: "next" },
    },
  }, { declare, name: "run" });
}

function textOf(result: Record<string, unknown> | undefined): string {
  const content = result?.content as { text?: string }[] | undefined;
  return content?.[0]?.text ?? "";
}

/** 태스크가 끝날 때까지 tasks/get으로 polled 상태를 읽는다. */
async function untilTerminal(taskId: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const got    = await rpc("tasks/get", { taskId }, { declare: true, name: taskId });
    const result = got.result ?? {};
    if (result.status !== "working") return result;
    if (Date.now() > deadline) throw new Error(`task ${taskId} did not reach a terminal status`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

describe("Tasks 확장(io.modelcontextprotocol/tasks)", () => {
  it("server/discover가 확장 능력을 알린다", async () => {
    const got = await rpc("server/discover", {}, { declare: true });
    const capabilities = got.result?.capabilities as { extensions?: Record<string, unknown> } | undefined;
    expect(capabilities?.extensions?.[EXTENSION]).toBeDefined();
  });

  it("확장을 선언한 클라이언트는 태스크 핸들을 받고 tasks/get으로 결과를 읽는다", async () => {
    const started = await startTask("/slow", true);
    const handle  = started.result ?? {};
    expect(handle.resultType).toBe("task");
    expect(handle.taskId).toMatch(/^task_/);
    expect(handle.status).toBe("working");
    expect(handle.content).toEqual([]);
    expect(handle.pollIntervalMs).toBe(1000);
    expect(handle.ttlMs).toBeGreaterThan(0);

    const taskId  = handle.taskId as string;
    const running = await rpc("tasks/get", { taskId }, { declare: true, name: taskId });
    expect(running.result?.resultType).toBe("complete");
    expect(running.result?.status).toBe("working");
    expect(running.result?.taskId).toBe(taskId);

    const done = await untilTerminal(taskId);
    expect(done.status).toBe("completed");
    expect(done.resultType).toBe("complete");
    const result = done.result as Record<string, unknown> | undefined;
    expect(textOf(result)).toContain("[cwd] ");
    expect(textOf(result)).toContain("ok");
  });

  it("선언하지 않은 클라이언트는 기존 봉투를 받고 tasks/* 는 거절된다", async () => {
    const started = await startTask("/slow", false);
    expect(started.result?.resultType).toBe("complete");
    expect(textOf(started.result)).toContain("task_id");

    const taskId = ((started.result?.structuredContent as { task?: { task_id?: string } } | undefined)?.task?.task_id) ?? "";
    expect(taskId).toMatch(/^task_/);

    const got = await rpc("tasks/get", { taskId }, { declare: false, name: taskId });
    expect(got.error?.code).toBe(-32602);

    const cancelled = await rpc("tasks/cancel", { taskId }, { declare: false, name: taskId });
    expect(cancelled.error?.code).toBe(-32602);
  });

  it("2025-era 요청에는 tasks/* 를 서비스하지 않는다", async () => {
    const got = await rpc("tasks/get", { taskId: "task_unknown" }, { legacy: true });
    expect(got.error?.code).toBe(-32602);
  });

  it("모르는 taskId는 invalid params로 거절한다", async () => {
    const got = await rpc("tasks/get", { taskId: "task_unknown" }, { declare: true, name: "task_unknown" });
    expect(got.error?.code).toBe(-32602);

    const update = await rpc("tasks/update", { taskId: "task_unknown", inputResponses: {} }, { declare: true, name: "task_unknown" });
    expect(update.error?.code).toBe(-32602);

    const cancel = await rpc("tasks/cancel", { taskId: "task_unknown" }, { declare: true, name: "task_unknown" });
    expect(cancel.error?.code).toBe(-32602);
  });

  it("tasks/update는 빈 확인을 돌려준다", async () => {
    const started = await startTask("/slow", true);
    const taskId  = started.result?.taskId as string;
    const ack     = await rpc("tasks/update", { taskId, inputResponses: { k1: { action: "accept" } } }, { declare: true, name: taskId });
    expect(ack.result?.resultType).toBe("complete");
    await untilTerminal(taskId);
  });

  it("tasks/cancel은 빈 확인을 돌려주고 태스크는 cancelled로 끝난다", async () => {
    const started = await startTask("/hang", true);
    const taskId  = started.result?.taskId as string;
    const ack     = await rpc("tasks/cancel", { taskId }, { declare: true, name: taskId });
    expect(ack.result?.resultType).toBe("complete");

    const done = await untilTerminal(taskId);
    expect(done.status).toBe("cancelled");
  });
});
