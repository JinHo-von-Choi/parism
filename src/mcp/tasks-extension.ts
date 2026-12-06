/**
 * 공식 Tasks 확장(io.modelcontextprotocol/tasks, SEP-2663).
 *
 * run(mode: "task")로 시작한 명령을 tools/call 결과로 바로 돌려주지 않고 태스크 핸들로 돌려준다.
 * 핸들은 이 확장을 요청별 능력으로 선언한 클라이언트에만 나간다. 선언하지 않은 클라이언트는
 * 지금처럼 { task: ... } 봉투를 받는다.
 *
 * 태스크 상태는 엔진이 보관한다. 여기서는 엔진 스냅숏을 확장 와이어 모양으로 옮길 뿐이고,
 * 식별자는 엔진의 task_id를 그대로 쓴다. 서비스는 핸들로 내보낸 적이 없으므로 tasks/* 로 받지 않는다.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-06
 */

import { CLIENT_CAPABILITIES_META_KEY, INVALID_PARAMS, MissingRequiredClientCapabilityError, PROTOCOL_VERSION_META_KEY, ProtocolError } from "@modelcontextprotocol/server";
import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z }                                                  from "zod";
import type { ParismEngine }                                  from "../facade/engine.js";
import type { TaskSnapshot }                                  from "../engine/tasks.js";
import type { ResponseEnvelope }                              from "../types/envelope.js";

export const TASKS_EXTENSION_ID = "io.modelcontextprotocol/tasks";

/** 클라이언트에게 권하는 폴링 간격(ms). */
const POLL_INTERVAL_MS = 1_000;

/** SDK가 결과에 붙이는 _meta(serverInfo 등)를 위해 남겨 두는 바이트. */
const SDK_META_RESERVE = 256;

/** 결과 봉투를 실을 수 있는 최소 예산(바이트). 남은 예산이 이보다 작으면 결과를 싣지 않는다. */
const MIN_RESULT_BUDGET = 1_024;

export interface TasksExtensionOptions {
  /** 실행 중인 태스크가 엔진에서 끝나는 시간(ms). 0은 무제한이라 ttlMs가 null이 된다. */
  runningTtlMs:  number;
  /** 끝난 태스크의 결과를 엔진이 보관하는 시간(ms). */
  finishedTtlMs: number;
  /** 이 서버의 응답 상한(바이트). 없으면 상한을 적용하지 않는다. */
  maxResponseBytes: number | undefined;
  /** 이 인스턴스가 2026-07-28 연결인지. 2025-era 인스턴스에서는 확장을 켜지 않는다. */
  enabled: boolean;
  /** 태스크 결과 봉투를 그 요청의 tools/call 결과로 바꾸는 함수. maxBytes는 이 결과에 쓸 수 있는 상한이다. */
  toResult:      (envelope: ResponseEnvelope, maxBytes: number | undefined) => CallToolResult;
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
  ttlMs:          number | null;
  pollIntervalMs: number;
};

/** tasks/get이 돌려주는 태스크 상태. 끝난 태스크는 결과가 함께 실린다. */
export type TaskView = {
  taskId:         string;
  status:         ExtensionTaskStatus;
  createdAt:      string;
  lastUpdatedAt:  string;
  ttlMs:          number | null;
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
   * 능력은 요청마다 실리는 값이라 세션 상태를 보지 않는다.
   * 2025-era 연결은 봉투를 검사하지 않고 봉투가 없어도 요청을 받으므로, 봉투의 프로토콜 판본이
   * 2025 판본이면 선언이 있어도 확장을 켜지 않는다. 이 확장은 2025-11-25에 정의되어 있지 않다.
   * 진입 계층이 2025-era로 정한 인스턴스는 봉투에 2026 판본을 실어 보내도 켜지지 않는다.
   */
  declares(ctx: ServerContext | undefined): boolean {
    if (!this.opts.enabled) return false;
    const envelope = ctx?.mcpReq.envelope as Record<string, unknown> | undefined;
    if (envelope === undefined) return false;
    const revision = envelope[PROTOCOL_VERSION_META_KEY];
    if (typeof revision !== "string" || revision.startsWith("2025-")) return false;
    const capabilities = envelope[CLIENT_CAPABILITIES_META_KEY] as { extensions?: Record<string, unknown> } | undefined;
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
    /** 2025-era 인스턴스는 이 확장을 광고하지 않는다. tasks/* 는 필요한 능력을 알리며 거절한다. */
    if (this.opts.enabled) server.server.registerCapabilities({ extensions: { [TASKS_EXTENSION_ID]: {} } });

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
      /** inputResponses는 SDK가 params에서 뽑아 문맥으로 넘긴다. 없으면 요청 형식이 잘못된 것이다. */
      if (ctx.mcpReq.inputResponses === undefined) {
        throw new ProtocolError(INVALID_PARAMS, "tasks/update requires inputResponses");
      }
      return { resultType: "complete" };
    });

    server.server.setRequestHandler("tasks/cancel", { params, result }, (given, ctx) => {
      this.requireDeclared(ctx);
      /** 서비스를 멈추지 않도록, 취소 전에 명령 태스크인지부터 확인한다. */
      this.lookup(given.taskId);
      this.engine.taskCancel(given.taskId);
      return { resultType: "complete" };
    });
  }

  /** 확장을 선언하지 않은 클라이언트의 tasks/* 요청은 필요한 능력을 알리며 거절한다. */
  private requireDeclared(ctx: ServerContext): void {
    if (!this.declares(ctx)) {
      throw new MissingRequiredClientCapabilityError(
        { requiredCapabilities: { extensions: { [TASKS_EXTENSION_ID]: {} } } },
        `this request needs the ${TASKS_EXTENSION_ID} extension in its clientCapabilities`,
      );
    }
  }

  /** 모르는 식별자와 서비스 식별자는 invalid params로 거절한다. */
  private lookup(taskId: string): TaskSnapshot {
    const lookup = this.engine.taskStatus(taskId);
    if (!lookup.found) throw new ProtocolError(INVALID_PARAMS, lookup.message);
    if (lookup.task.service !== undefined) {
      throw new ProtocolError(INVALID_PARAMS, `'${taskId}' is a service, not a task handle; read it with run({ task_id })`);
    }
    return lookup.task;
  }

  private view(task: TaskSnapshot): TaskView {
    const createdAt     = task.started_at;
    const lastUpdatedAt = new Date(Date.parse(createdAt) + task.elapsed_ms).toISOString();
    const outer: Omit<TaskView, "result"> = {
      taskId:         task.task_id,
      status:         task.state === "running" ? "working" : task.state === "cancelled" ? "cancelled" : "completed",
      createdAt,
      lastUpdatedAt,
      ttlMs:          this.ttl(task),
      pollIntervalMs: POLL_INTERVAL_MS,
    };
    if (outer.status !== "completed" || !task.result) return outer;
    const result = this.embeddedResult(task, outer);
    return result === undefined ? outer : { ...outer, result };
  }

  /**
   * 생성 시점부터 만료까지의 기간(ms). 남은 시간이 아니라 기간이라 조회마다 같은 값이 나온다.
   * 실행 중에는 엔진의 실행 시간 제한이 만료 시점이고, 끝난 뒤에는 끝난 시각에 보관 기간을 더한 시점이다.
   * 실행 시간 제한이 무제한이면 만료 시점이 없으므로 null이다.
   */
  private ttl(task: TaskSnapshot): number | null {
    if (task.state === "running") return this.opts.runningTtlMs > 0 ? this.opts.runningTtlMs : null;
    return task.elapsed_ms + this.opts.finishedTtlMs;
  }

  /**
   * 태스크 필드까지 합쳐 서버 상한을 넘지 않도록 결과 봉투를 줄여서 싣는다.
   * 남은 예산이 최소 봉투보다 작으면 결과를 싣지 않는다. 상한을 넘겨 보내는 것보다 상태만 알리고
   * run({ task_id })로 읽게 하는 편이 낫다.
   */
  private embeddedResult(task: TaskSnapshot, outer: Omit<TaskView, "result">): CallToolResult | undefined {
    const envelope = task.result!;
    const max      = this.opts.maxResponseBytes;
    if (max === undefined) return this.opts.toResult(envelope, undefined);
    const overhead = Buffer.byteLength(JSON.stringify({ resultType: "complete", ...outer }), "utf8") + SDK_META_RESERVE;
    const budget   = max - overhead;
    if (budget < MIN_RESULT_BUDGET) return undefined;
    return this.opts.toResult(envelope, budget);
  }
}
