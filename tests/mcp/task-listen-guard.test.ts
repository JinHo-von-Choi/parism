/**
 * 태스크 상태 알림 구독 거절(TaskNotificationGuardTransport) 시험.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-06
 */

import { describe, it, expect } from "vitest";
import { PassThrough }          from "node:stream";
import { McpServer }            from "@modelcontextprotocol/server";
import type { JSONRPCMessage, MessageExtraInfo, Transport, TransportSendOptions } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { TaskNotificationGuardTransport }   from "../../src/mcp/task-listen-guard.js";

const EXTENSION = "io.modelcontextprotocol/tasks";
const CAP_KEY   = "io.modelcontextprotocol/clientCapabilities";
const VER_KEY   = "io.modelcontextprotocol/protocolVersion";

/** 요청별 봉투. declare가 true면 이 요청에 확장 능력을 실는다. */
function envelope(declare: boolean): Record<string, unknown> {
  return {
    [VER_KEY]: "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "listen-test", version: "1" },
    [CAP_KEY]: declare ? { extensions: { [EXTENSION]: {} } } : {},
  };
}

function listen(id: number, notifications: Record<string, unknown>, declare = false): JSONRPCMessage {
  return {
    jsonrpc: "2.0",
    id,
    method:  "subscriptions/listen",
    params:  { notifications, _meta: envelope(declare) },
  } as unknown as JSONRPCMessage;
}

/** 안쪽 전송 대역. 진입 계층에 넘긴 메시지와 와이어에 쓴 메시지를 그대로 기록한다. */
class RecordingTransport implements Transport {
  readonly sent: JSONRPCMessage[] = [];
  onclose?:   () => void;
  onerror?:   (error: Error) => void;
  onmessage?: <T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void;

  async start(): Promise<void> {}
  async send(message: JSONRPCMessage, _options?: TransportSendOptions): Promise<void> { this.sent.push(message); }
  async close(): Promise<void> { this.onclose?.(); }

  /** 와이어에서 메시지가 도착한 것처럼 넣는다. */
  inbound(message: JSONRPCMessage): void { this.onmessage?.(message); }
}

interface ErrorReply {
  id:     number;
  error:  { code: number; message: string; data?: { requiredCapabilities?: { extensions?: Record<string, unknown> } } };
}

describe("TaskNotificationGuardTransport", () => {
  it("확장을 선언하지 않은 태스크 알림 구독은 -32021로 거절하고 진입 계층에 넘기지 않는다", () => {
    const inner     = new RecordingTransport();
    const guard     = new TaskNotificationGuardTransport(inner);
    const forwarded: JSONRPCMessage[] = [];
    guard.onmessage = (message) => { forwarded.push(message); };

    inner.inbound(listen(7, { taskIds: ["task_1"] }));

    expect(forwarded).toHaveLength(0);
    expect(inner.sent).toHaveLength(1);
    const reply = inner.sent[0] as unknown as ErrorReply;
    expect(reply.id).toBe(7);
    expect(reply.error.code).toBe(-32021);
    expect(reply.error.data?.requiredCapabilities?.extensions?.[EXTENSION]).toBeDefined();
  });

  it("확장을 선언한 태스크 알림 구독은 그대로 통과시킨다", () => {
    const inner     = new RecordingTransport();
    const guard     = new TaskNotificationGuardTransport(inner);
    const forwarded: JSONRPCMessage[] = [];
    guard.onmessage = (message) => { forwarded.push(message); };

    inner.inbound(listen(8, { taskIds: ["task_1"] }, true));

    expect(forwarded).toHaveLength(1);
    expect(inner.sent).toHaveLength(0);
  });

  it("태스크 알림을 요청하지 않는 구독은 그대로 통과시킨다", () => {
    const inner     = new RecordingTransport();
    const guard     = new TaskNotificationGuardTransport(inner);
    const forwarded: JSONRPCMessage[] = [];
    guard.onmessage = (message) => { forwarded.push(message); };

    inner.inbound(listen(9,  { toolsListChanged: true }));
    inner.inbound(listen(10, { taskIds: [] }));

    expect(forwarded).toHaveLength(2);
    expect(inner.sent).toHaveLength(0);
  });

  it("구독 요청이 아닌 메시지는 그대로 통과시킨다", () => {
    const inner     = new RecordingTransport();
    const guard     = new TaskNotificationGuardTransport(inner);
    const forwarded: JSONRPCMessage[] = [];
    guard.onmessage = (message) => { forwarded.push(message); };

    inner.inbound({ jsonrpc: "2.0", id: 11, method: "tools/list", params: { _meta: envelope(false) } } as unknown as JSONRPCMessage);
    inner.inbound({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 11 } } as unknown as JSONRPCMessage);

    expect(forwarded).toHaveLength(2);
    expect(inner.sent).toHaveLength(0);
  });

  it("안쪽 전송의 오류와 종료를 그대로 알린다", () => {
    const inner   = new RecordingTransport();
    const guard   = new TaskNotificationGuardTransport(inner);
    const errors: Error[] = [];
    let closed = false;
    guard.onerror = (error) => { errors.push(error); };
    guard.onclose = ()       => { closed = true; };

    const failure = new Error("wire failed");
    inner.onerror?.(failure);
    inner.onclose?.();

    expect(errors).toEqual([failure]);
    expect(closed).toBe(true);
  });
});

describe("serveStdio와 함께", () => {
  it("선언 없는 태스크 알림 구독만 거절하고 나머지 요청은 그대로 처리한다", async () => {
    const stdin  = new PassThrough();
    const stdout = new PassThrough();
    const lines: string[] = [];
    stdout.setEncoding("utf8");
    stdout.on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) if (line.trim() !== "") lines.push(line);
    });

    const handle = serveStdio(
      () => new McpServer({ name: "listen-test", version: "1" }, { capabilities: { tools: {} } }),
      { transport: new TaskNotificationGuardTransport(new StdioServerTransport(stdin, stdout)) },
    );

    try {
      stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: envelope(false) } })}\n`);
      stdin.write(`${JSON.stringify(listen(2, { taskIds: ["task_1"] }))}\n`);
      stdin.write(`${JSON.stringify(listen(3, { taskIds: ["task_1"] }, true))}\n`);
      stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: { _meta: envelope(false) } })}\n`);

      const parsed = (): Record<string, unknown>[] =>
        lines.map((line) => { try { return JSON.parse(line) as Record<string, unknown>; } catch { return undefined; } })
          .filter((m): m is Record<string, unknown> => m !== undefined);

      const deadline = Date.now() + 15_000;
      for (;;) {
        const messages = parsed();
        const rejected = messages.find((m) => m.id === 2);
        const listed   = messages.find((m) => m.id === 4);
        const acked    = messages.some((m) => m.method === "notifications/subscriptions/acknowledged"
          && (m.params as { _meta?: Record<string, unknown> } | undefined)?._meta?.["io.modelcontextprotocol/subscriptionId"] === 3);
        if (rejected && listed && acked) {
          expect((rejected.error as { code?: number } | undefined)?.code).toBe(-32021);
          expect(listed.error).toBeUndefined();
          expect(messages.some((m) => m.id === 2 && m.result !== undefined)).toBe(false);
          break;
        }
        if (Date.now() > deadline) throw new Error(`기다린 응답이 오지 않았다: ${lines.join(" | ")}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    } finally {
      stdin.end();
      await handle.close();
    }
  }, 30_000);
});
