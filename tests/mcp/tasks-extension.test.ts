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
import { mkdtempSync, rmSync, writeFileSync }  from "node:fs";
import { tmpdir }                             from "node:os";
import path                                   from "node:path";
import { createMcpHandler, InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer }                       from "../../src/server.js";
import { DEFAULT_CONFIG }                     from "../../src/config/loader.js";
import { createRegistry }                     from "../../src/parsers/index.js";

const EXTENSION = "io.modelcontextprotocol/tasks";
const CAP_KEY   = "io.modelcontextprotocol/clientCapabilities";
const VER_KEY   = "io.modelcontextprotocol/protocolVersion";

const dir = mkdtempSync(path.join(tmpdir(), "parism-tasks-"));
writeFileSync(path.join(dir, "big.txt"), Array.from({ length: 400 }, (_, i) => `line ${i} ${"x".repeat(100)}`).join("\n") + "\n");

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

function config(overrides: { maxResponseBytes?: number; taskTimeoutMs?: number } = {}): ReturnType<typeof structuredClone> {
  const c = structuredClone(DEFAULT_CONFIG);
  c.guard.allowed_paths = [dir];
  c.mcp = { surface: "core", max_response_bytes: overrides.maxResponseBytes ?? 40_000 };
  if (overrides.taskTimeoutMs !== undefined) c.tasks = { ...c.tasks, timeout_ms: overrides.taskTimeoutMs };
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
function envelope(declare: boolean, revision = "2026-07-28"): Record<string, unknown> {
  return {
    [VER_KEY]: revision,
    "io.modelcontextprotocol/clientInfo": { name: "tasks-test", version: "1" },
    [CAP_KEY]: declare ? { extensions: { [EXTENSION]: {} } } : {},
  };
}

type WireMessage = RpcResponse & { id?: number };

/** 응답 본문에서 JSON-RPC 메시지를 읽는다. 평문 JSON과 SSE(data: 줄) 둘 다 받는다. */
function messagesOf(text: string): WireMessage[] {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as unknown;
    return (Array.isArray(parsed) ? parsed : [parsed]) as WireMessage[];
  }
  return text.split("\n")
    .map(line => { if (!line.startsWith("data: ")) return undefined; try { return JSON.parse(line.slice(6)) as WireMessage; } catch { return undefined; } })
    .filter((m): m is WireMessage => m !== undefined);
}

async function rpc(
  target: typeof handler,
  method: string,
  params: Record<string, unknown>,
  options: { declare?: boolean; name?: string } = {},
): Promise<RpcResponse> {
  const headers: Record<string, string> = {
    "content-type":          "application/json",
    accept:                  "application/json, text/event-stream",
    "mcp-protocol-version":  "2026-07-28",
    "mcp-method":            method,
  };
  if (options.name !== undefined) headers["mcp-name"] = options.name;

  const id       = nextId++;
  const response = await target.fetch(new Request("http://test.local/mcp", {
    method: "POST",
    headers,
    body:   JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta: envelope(options.declare === true) } }),
  }));
  const text = await response.text();
  const hit  = messagesOf(text).find(m => m.id === id);
  if (hit === undefined) throw new Error(`no JSON-RPC response for ${method}: ${text.slice(0, 200)}`);
  return hit;
}

/** run(mode: "task")로 명령을 시작한다. */
async function startTask(target: typeof handler, url: string, declare: boolean): Promise<RpcResponse> {
  return rpc(target, "tools/call", {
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

/** 결과 텍스트의 배너 뒤 JSON을 읽는다. */
function payloadOf(result: Record<string, unknown> | undefined): Record<string, unknown> {
  const text = textOf(result);
  const at   = text.indexOf("\n\n");
  return JSON.parse(at >= 0 ? text.slice(at + 2) : text) as Record<string, unknown>;
}

/** 태스크가 끝날 때까지 tasks/get으로 상태를 읽는다. 폴링 중 오류가 오면 실패한다. */
async function untilTerminal(taskId: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const got = await rpc(handler, "tasks/get", { taskId }, { declare: true, name: taskId });
    if (got.error !== undefined) throw new Error(`tasks/get failed: ${got.error.code} ${got.error.message}`);
    const result = got.result ?? {};
    if (result.status !== "working") return result;
    if (Date.now() > deadline) throw new Error(`task ${taskId} did not reach a terminal status`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

describe("Tasks 확장(io.modelcontextprotocol/tasks)", () => {
  it("server/discover가 확장 능력을 알린다", async () => {
    const got          = await rpc(handler, "server/discover", {}, { declare: true });
    const capabilities = got.result?.capabilities as { extensions?: Record<string, unknown> } | undefined;
    expect(capabilities?.extensions?.[EXTENSION]).toBeDefined();
  });

  it("확장을 선언한 클라이언트는 태스크 핸들을 받고 tasks/get으로 결과를 읽는다", async () => {
    const started = await startTask(handler, "/slow", true);
    const handle  = started.result ?? {};
    expect(handle.resultType).toBe("task");
    expect(handle.taskId).toMatch(/^task_/);
    expect(handle.status).toBe("working");
    expect(handle.content).toEqual([]);
    expect(handle.pollIntervalMs).toBe(1000);
    expect(handle.ttlMs).toBe(600_000);

    const taskId  = handle.taskId as string;
    const running = await rpc(handler, "tasks/get", { taskId }, { declare: true, name: taskId });
    expect(running.result?.resultType).toBe("complete");
    expect(running.result?.status).toBe("working");
    expect(running.result?.taskId).toBe(taskId);
    expect(running.result?.ttlMs).toBe(handle.ttlMs);

    const done = await untilTerminal(taskId);
    expect(done.status).toBe("completed");
    expect(done.resultType).toBe("complete");
    const envelope = payloadOf(done.result as Record<string, unknown>);
    expect(envelope.ok).toBe(true);
    expect(envelope.exitCode).toBe(0);
    expect(JSON.stringify(envelope.stdout)).toContain("ok");
  });

  it("ttlMs는 조회마다 같은 값이고 끝난 뒤에는 보관 기간을 더한 값이다", async () => {
    const started = await startTask(handler, "/slow", true);
    const taskId  = started.result?.taskId as string;
    const first   = await rpc(handler, "tasks/get", { taskId }, { declare: true, name: taskId });
    await new Promise(resolve => setTimeout(resolve, 300));
    const second  = await rpc(handler, "tasks/get", { taskId }, { declare: true, name: taskId });
    expect(second.result?.ttlMs).toBe(first.result?.ttlMs);

    const done = await untilTerminal(taskId);
    expect(done.ttlMs).toBeGreaterThan(600_000);
    const again = await rpc(handler, "tasks/get", { taskId }, { declare: true, name: taskId });
    expect(again.result?.ttlMs).toBe(done.ttlMs);
  });

  it("실행 시간 제한이 무제한이면 실행 중 ttlMs가 null이다", async () => {
    const unlimitedServer = createServer(config({ taskTimeoutMs: 0 }) as never, createRegistry());
    const unlimited       = createMcpHandler(() => unlimitedServer);
    const started   = await startTask(unlimited, "/slow", true);
    expect(started.result?.ttlMs).toBeNull();
    const taskId = started.result?.taskId as string;
    await rpc(unlimited, "tasks/cancel", { taskId }, { declare: true, name: taskId });
  });

  it("선언하지 않은 클라이언트는 기존 봉투를 받고 tasks/* 는 필요한 능력을 알리며 거절된다", async () => {
    const started = await startTask(handler, "/slow", false);
    expect(started.result?.resultType).toBe("complete");
    expect(textOf(started.result)).toContain("task_id");

    const taskId = ((started.result?.structuredContent as { task?: { task_id?: string } } | undefined)?.task?.task_id) ?? "";
    expect(taskId).toMatch(/^task_/);

    const got = await rpc(handler, "tasks/get", { taskId }, { declare: false, name: taskId });
    expect(got.error?.code).toBe(-32021);
    expect((got.error as { data?: { requiredCapabilities?: { extensions?: Record<string, unknown> } } }).data?.requiredCapabilities?.extensions?.[EXTENSION]).toBeDefined();

    const update = await rpc(handler, "tasks/update", { taskId, inputResponses: {} }, { declare: false, name: taskId });
    expect(update.error?.code).toBe(-32021);

    const cancelled = await rpc(handler, "tasks/cancel", { taskId }, { declare: false, name: taskId });
    expect(cancelled.error?.code).toBe(-32021);
  });

  it("모르는 taskId는 invalid params로 거절한다", async () => {
    const got = await rpc(handler, "tasks/get", { taskId: "task_unknown" }, { declare: true, name: "task_unknown" });
    expect(got.error?.code).toBe(-32602);

    const update = await rpc(handler, "tasks/update", { taskId: "task_unknown", inputResponses: {} }, { declare: true, name: "task_unknown" });
    expect(update.error?.code).toBe(-32602);

    const cancel = await rpc(handler, "tasks/cancel", { taskId: "task_unknown" }, { declare: true, name: "task_unknown" });
    expect(cancel.error?.code).toBe(-32602);
  });

  it("tasks/update는 inputResponses가 있어야 하고, 있으면 빈 확인을 돌려준다", async () => {
    const started = await startTask(handler, "/slow", true);
    const taskId  = started.result?.taskId as string;

    const missing = await rpc(handler, "tasks/update", { taskId }, { declare: true, name: taskId });
    expect(missing.error?.code).toBe(-32602);

    const ack = await rpc(handler, "tasks/update", { taskId, inputResponses: { k1: { action: "accept" } } }, { declare: true, name: taskId });
    expect(Object.keys(ack.result ?? {}).sort()).toEqual(["_meta", "resultType"]);
    expect(ack.result?.resultType).toBe("complete");
    await untilTerminal(taskId);
  });

  it("tasks/cancel은 빈 확인을 돌려주고 태스크는 cancelled로 끝난다", async () => {
    const started = await startTask(handler, "/hang", true);
    const taskId  = started.result?.taskId as string;
    const ack     = await rpc(handler, "tasks/cancel", { taskId }, { declare: true, name: taskId });
    expect(Object.keys(ack.result ?? {}).sort()).toEqual(["_meta", "resultType"]);

    const done = await untilTerminal(taskId);
    expect(done.status).toBe("cancelled");
  });

  it("서비스 식별자는 tasks/* 로 조회하거나 취소할 수 없다", async () => {
    const started = await rpc(handler, "tools/call", {
      name:      "run",
      arguments: { command: "ping -c 20 127.0.0.1", cwd: dir, mode: "service", options: { ready_pattern: "^PING" } },
    }, { declare: true, name: "run" });
    const serviceId = ((started.result?.structuredContent as { task?: { task_id?: string } } | undefined)?.task?.task_id) ?? "";
    expect(serviceId).toMatch(/^svc_/);

    const got = await rpc(handler, "tasks/get", { taskId: serviceId }, { declare: true, name: serviceId });
    expect(got.error?.code).toBe(-32602);

    const cancel = await rpc(handler, "tasks/cancel", { taskId: serviceId }, { declare: true, name: serviceId });
    expect(cancel.error?.code).toBe(-32602);

    /** 취소가 거절됐으므로 서비스는 아직 살아 있다. */
    const alive = await rpc(handler, "tools/call", { name: "run", arguments: { task_id: serviceId } }, { declare: true, name: "run" });
    expect(textOf(alive.result)).toContain('"state":"running"');

    await rpc(handler, "tools/call", { name: "run", arguments: { task_id: serviceId, cancel: true } }, { declare: true, name: "run" });
  });

  it("tasks/get 응답은 mcp.max_response_bytes를 넘지 않는다", async () => {
    const smallServer = createServer(config({ maxResponseBytes: 2_000 }) as never, createRegistry());
    const small       = createMcpHandler(() => smallServer);
    const started = await rpc(small, "tools/call", {
      name:      "run",
      arguments: { command: `cat ${path.join(dir, "big.txt")}`, cwd: dir, mode: "task", options: { contract_version: "next" } },
    }, { declare: true, name: "run" });
    const taskId = started.result?.taskId as string;
    expect(taskId).toMatch(/^task_/);

    const deadline = Date.now() + 15_000;
    for (;;) {
      const got = await rpc(small, "tasks/get", { taskId }, { declare: true, name: taskId });
      if (got.error !== undefined) throw new Error(`tasks/get failed: ${got.error.code}`);
      if (got.result?.status !== "working") {
        expect(Buffer.byteLength(JSON.stringify(got.result), "utf8")).toBeLessThanOrEqual(2_000);
        break;
      }
      if (Date.now() > deadline) throw new Error("task did not finish");
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  });

  it("상한이 너무 작으면 결과를 싣지 않고 상태만 돌려준다", async () => {
    const tinyServer = createServer(config({ maxResponseBytes: 700 }) as never, createRegistry());
    const tiny       = createMcpHandler(() => tinyServer);
    const started    = await rpc(tiny, "tools/call", {
      name:      "run",
      arguments: { command: `cat ${path.join(dir, "big.txt")}`, cwd: dir, mode: "task", options: { contract_version: "next" } },
    }, { declare: true, name: "run" });
    const taskId = started.result?.taskId as string;
    expect(taskId).toMatch(/^task_/);

    const deadline = Date.now() + 15_000;
    for (;;) {
      const got = await rpc(tiny, "tasks/get", { taskId }, { declare: true, name: taskId });
      if (got.error !== undefined) throw new Error(`tasks/get failed: ${got.error.code}`);
      if (got.result?.status !== "working") {
        expect(got.result?.status).toBe("completed");
        expect(got.result?.result).toBeUndefined();
        expect(Buffer.byteLength(JSON.stringify(got.result), "utf8")).toBeLessThanOrEqual(700);
        break;
      }
      if (Date.now() > deadline) throw new Error("task did not finish");
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  });
});

describe("2025-era 연결", () => {
  it("확장을 선언해도 핸들을 내지 않고 tasks/* 를 필요한 능력을 알리며 거절한다", async () => {
    const server = createServer(config() as never, createRegistry());
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const inbox: WireMessage[] = [];
    clientSide.onmessage = message => { inbox.push(message as WireMessage); };
    await Promise.all([server.connect(serverSide), clientSide.start()]);

    /** 2025-era는 HTTP 진입점이 받지 않으므로 메모리 전송으로 원본 JSON-RPC를 주고받는다. */
    async function ask(method: string, params: Record<string, unknown>): Promise<RpcResponse> {
      const id = nextId++;
      await clientSide.send({ jsonrpc: "2.0", id, method, params });
      const deadline = Date.now() + 10_000;
      for (;;) {
        const hit = inbox.find(m => m.id === id);
        if (hit !== undefined) return hit;
        if (Date.now() > deadline) throw new Error(`no response for ${method}`);
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    }

    const task = {
      name:      "run",
      arguments: {
        command: `curl -s http://127.0.0.1:${port}/slow`,
        cwd:     dir,
        mode:    "task",
        options: { contract_version: "next" },
      },
    };

    try {
      const init = await ask("initialize", {
        protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy", version: "1" },
      });
      expect(init.result?.protocolVersion).toBeDefined();
      await clientSide.send({ jsonrpc: "2.0", method: "notifications/initialized" });

      const started = await ask("tools/call", task);
      expect(started.result?.taskId).toBeUndefined();
      const taskId = ((started.result?.structuredContent as { task?: { task_id?: string } } | undefined)?.task?.task_id) ?? "";
      expect(taskId).toMatch(/^task_/);

      const got = await ask("tasks/get", { taskId });
      expect(got.error?.code).toBe(-32021);

      /** 2025 판본을 실은 봉투로 능력을 선언해도 결과는 같다. */
      const claimed = await ask("tasks/get", { taskId, _meta: envelope(true, "2025-11-25") });
      expect(claimed.error?.code).toBe(-32021);

      const spoofed = await ask("tools/call", { ...task, _meta: envelope(true, "2025-11-25") });
      expect(spoofed.result?.taskId).toBeUndefined();
      expect(textOf(spoofed.result)).toContain("task_id");
    } finally {
      await clientSide.close();
    }
  });

  it("2025-era 인스턴스는 2026 판본을 실은 봉투로도 핸들을 내지 않는다", async () => {
    const server = createServer(config() as never, createRegistry(), { era: "legacy" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const inbox: WireMessage[] = [];
    clientSide.onmessage = message => { inbox.push(message as WireMessage); };
    await Promise.all([server.connect(serverSide), clientSide.start()]);

    async function ask(method: string, params: Record<string, unknown>): Promise<RpcResponse> {
      const id = nextId++;
      await clientSide.send({ jsonrpc: "2.0", id, method, params });
      const deadline = Date.now() + 10_000;
      for (;;) {
        const hit = inbox.find(m => m.id === id);
        if (hit !== undefined) return hit;
        if (Date.now() > deadline) throw new Error(`no response for ${method}`);
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    }

    try {
      const init = await ask("initialize", {
        protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy", version: "1" },
      });
      expect(init.result?.protocolVersion).toBeDefined();
      await clientSide.send({ jsonrpc: "2.0", method: "notifications/initialized" });

      const spoofed = await ask("tools/call", {
        name:      "run",
        arguments: {
          command: `curl -s http://127.0.0.1:${port}/slow`,
          cwd:     dir,
          mode:    "task",
          options: { contract_version: "next" },
        },
        _meta: envelope(true, "2026-07-28"),
      });
      expect(spoofed.result?.taskId).toBeUndefined();
      expect(textOf(spoofed.result)).toContain("task_id");

      const got = await ask("tasks/get", { taskId: "task_unknown", _meta: envelope(true, "2026-07-28") });
      expect(got.error?.code).toBe(-32021);
    } finally {
      await clientSide.close();
    }
  });
});
