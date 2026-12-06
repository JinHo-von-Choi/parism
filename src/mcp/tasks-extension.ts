/**
 * 공식 Tasks 확장(io.modelcontextprotocol/tasks, SEP-2663).
 *
 * run(mode: "task")로 시작한 명령을 tools/call 결과로 바로 돌려주지 않고 태스크 핸들로 돌려준다.
 * 핸들은 이 확장을 요청별 능력으로 선언한 클라이언트에만 나간다. 선언하지 않은 클라이언트는
 * 지금처럼 { task: ... } 봉투를 받는다.
 *
 * 태스크 상태는 엔진이 보관한다. 여기서는 엔진 스냅숏을 확장 와이어 모양으로 옮길 뿐이고,
 * 식별자는 엔진의 task_id를 그대로 쓴다.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-06
 */

import { CLIENT_CAPABILITIES_META_KEY, INVALID_PARAMS, ProtocolError } from "@modelcontextprotocol/server";
import type { CallToolResult, McpServer, ServerContext }      from "@modelcontextprotocol/server";
import { z }                                                  from "zod";
import type { ParismEngine }                                  from "../facade/engine.js";
import type { TaskSnapshot }                                  from "../engine/tasks.js";
import type { ResponseEnvelope }                              from "../types/envelope.js";

export const TASKS_EXTENSION_ID = "io.modelcontextprotocol/tasks";

/** 클라이언트에게 권하는 폴링 간격(ms). */
const POLL_INTERVAL_MS = 1_000;

export interface TasksExtensionOptions {
  /** 실행 중인 태스크가 엔진에서 끝나는 시간(ms). 실행 중 ttlMs의 기준이다. */
  runningTtlMs:  number;
  /** 끝난 태스크의 결과를 엔진이 보관하는 시간(ms). 끝난 뒤 ttlMs의 기준이다. */
  finishedTtlMs: number;
  /** 태스크 결과 봉투를 그 요청의 tools/call 결과로 바꾸는 함수. */
  toResult:      (envelope: ResponseEnvelope) => CallToolResult;
}

/**
 * 확장 와이어의 태스크 상태. 엔진이 구분하는 세 상태만 옮긴다.
 * failed는 JSON-RPC 오류 전용이고 엔진은 그런 오류를 만들지 않으므로 쓰지 않는다.
 * 명령이 실패한 태스크는 isError가 붙은 결과를 담은 completed로 알린다.
 */
export type ExtensionTaskStatus = "working" | "completed" | "cancelled";

/** tools/call이 돌려주는 태스크 핸들. content는 SDK의 결과 검증이 배열을 요구하므로 비워 둔다. */
export type TaskHandle = CallToolResult & {
  resultType:     "task";
  taskId:         string;
  status:         ExtensionTaskStatus;
  createdAt:      string;
  lastUpdatedAt:  string;
  ttlMs:          number;
  pollIntervalMs: number;
};

/** tasks/get이 돌려주는 태스크 상태. 끝난 태스크는 결과가 함께 실린다. */
export type TaskView = {
  taskId:         string;
  status:         ExtensionTaskStatus;
  createdAt:      string;
  lastUpdatedAt:  string;
  ttlMs:          number;
  pollIntervalMs: number;
  result?:        CallToolResult;
};

export class TasksExtension {
  constructor(
    private readonly engine: ParismEngine,
    private readonly opts:   TasksExtensionOptions,
  ) {}

  /**
   * 이 요청을 보낸 클라이언트가 확장 능력을 선언했는지.
   * 능력은 요청마다 실리는 값이라 세션 상태를 보지 않는다. 2025-era 요청에는 봉투가 없어서 항상 false다.
   */
  declares(ctx: ServerContext | undefined): boolean {
    const envelope     = ctx?.mcpReq.envelope as Record<string, unknown> | undefined;
    const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY] as { extensions?: Record<string, unknown> } | undefined;
    return capabilities?.extensions?.[TASKS_EXTENSION_ID] !== undefined;
  }

  /** 방금 시작한 태스크의 핸들. */
  handle(task: TaskSnapshot): TaskHandle {
    const view = this.view(task);
    return {
      content:        [],
      resultType:     "task",
      taskId:         view.taskId,
      status:         view.status,
      createdAt:      view.createdAt,
      lastUpdatedAt:  view.lastUpdatedAt,
      ttlMs:          view.ttlMs,
      pollIntervalMs: view.pollIntervalMs,
    };
  }

  /** 서버 능력과 tasks/get·tasks/update·tasks/cancel 핸들러를 등록한다. */
  register(server: McpServer): void {
    server.server.registerCapabilities({ extensions: { [TASKS_EXTENSION_ID]: {} } });

    const params = z.object({ taskId: z.string() });
    const result = z.record(z.string(), z.unknown());

    server.server.setRequestHandler("tasks/get", { params, result }, (given, ctx) => {
      this.requireDeclared(ctx);
      return { resultType: "complete", ...this.view(this.lookup(given.taskId)) };
    });

    /** Parism 태스크는 입력을 요구하지 않는다. 받은 응답은 outstanding 요청이 없으므로 버린다. */
    server.server.setRequestHandler("tasks/update", { params, result }, (given, ctx) => {
      this.requireDeclared(ctx);
      this.lookup(given.taskId);
      return { resultType: "complete" };
    });

    server.server.setRequestHandler("tasks/cancel", { params, result }, (given, ctx) => {
      this.requireDeclared(ctx);
      const lookup = this.engine.taskCancel(given.taskId);
      if (!lookup.found) throw new ProtocolError(INVALID_PARAMS, lookup.message);
      return { resultType: "complete" };
    });
  }

  /** 확장을 선언하지 않은 클라이언트의 tasks/* 요청은 invalid params로 거절한다. */
  private requireDeclared(ctx: ServerContext): void {
    if (!this.declares(ctx)) {
      throw new ProtocolError(INVALID_PARAMS, `the client did not declare ${TASKS_EXTENSION_ID} on this request`);
    }
  }

  /** 모르는 식별자는 invalid params로 거절한다. */
  private lookup(taskId: string): TaskSnapshot {
    const lookup = this.engine.taskStatus(taskId);
    if (!lookup.found) throw new ProtocolError(INVALID_PARAMS, lookup.message);
    return lookup.task;
  }

  private view(task: TaskSnapshot): TaskView {
    const createdAt     = task.started_at;
    const lastUpdatedAt = new Date(Date.parse(createdAt) + task.elapsed_ms).toISOString();
    const base = {
      taskId:         task.task_id,
      createdAt,
      lastUpdatedAt,
      ttlMs:          this.remainingTtl(task),
      pollIntervalMs: POLL_INTERVAL_MS,
    };
    if (task.state === "running")   return { ...base, status: "working" };
    if (task.state === "cancelled") return { ...base, status: "cancelled" };
    return { ...base, status: "completed", ...(task.result && { result: this.opts.toResult(task.result) }) };
  }

  /** 엔진이 이 태스크를 아직 들고 있을 남은 시간(ms). */
  private remainingTtl(task: TaskSnapshot): number {
    const created  = Date.parse(task.started_at);
    const deadline = task.state === "running"
      ? created + this.opts.runningTtlMs
      : created + task.elapsed_ms + this.opts.finishedTtlMs;
    return Math.max(0, deadline - Date.now());
  }
}
