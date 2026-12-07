/**
 * 태스크 상태 알림 구독 요청을 거르는 전송 계층.
 *
 * SEP-2663은 클라이언트가 io.modelcontextprotocol/tasks 확장을 선언하지 않고
 * `subscriptions/listen`의 `params.notifications.taskIds`로 태스크 상태 알림을 요청하면
 * 서버가 `-32021`로 거절하도록 요구한다.
 *
 * `subscriptions/listen`은 SDK 진입 계층이 서버 인스턴스보다 먼저 처리하고, 구독 필터 스키마에
 * `taskIds`가 없어서 선언 없는 요청도 조용히 통과한다. 그래서 진입 계층이 메시지를 보기 전에 거른다.
 * 확장을 선언한 요청과 태스크 알림을 요청하지 않는 구독은 그대로 통과시킨다.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-06
 */

import { CLIENT_CAPABILITIES_META_KEY, MissingRequiredClientCapabilityError, isJSONRPCRequest } from "@modelcontextprotocol/server";
import type { JSONRPCMessage, JSONRPCRequest, MessageExtraInfo, Transport, TransportSendOptions } from "@modelcontextprotocol/server";
import { TASKS_EXTENSION_ID } from "./tasks-extension.js";

/** 태스크 상태 알림을 요청하는 subscriptions/listen인지. taskIds가 빈 배열이면 요청한 것이 아니다. */
export function requestsTaskNotifications(message: JSONRPCMessage): boolean {
  if (!isJSONRPCRequest(message) || message.method !== "subscriptions/listen") return false;
  const notifications = (message.params as { notifications?: unknown } | undefined)?.notifications;
  if (notifications === null || typeof notifications !== "object") return false;
  const taskIds = (notifications as { taskIds?: unknown }).taskIds;
  return Array.isArray(taskIds) && taskIds.length > 0;
}

/** 이 요청이 io.modelcontextprotocol/tasks 확장을 선언했는지. 능력은 요청마다 실리는 값이다. */
export function declaresTasksExtension(message: JSONRPCMessage): boolean {
  const meta         = (message as { params?: { _meta?: Record<string, unknown> } }).params?._meta;
  const capabilities = meta?.[CLIENT_CAPABILITIES_META_KEY] as { extensions?: Record<string, unknown> } | undefined;
  return capabilities?.extensions?.[TASKS_EXTENSION_ID] !== undefined;
}

/**
 * 안쪽 전송을 감싸 태스크 알림 구독 요청만 걸러 내는 전송.
 * 걸러 낸 요청에는 필요한 능력을 알리는 `-32021`을 직접 쓰고 진입 계층에 넘기지 않는다.
 */
export class TaskNotificationGuardTransport implements Transport {
  onclose?:   () => void;
  onerror?:   (error: Error) => void;
  onmessage?: <T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void;

  constructor(private readonly inner: Transport) {
    inner.onmessage = (message, extra) => { this.receive(message, extra); };
    inner.onerror   = (error)          => { this.onerror?.(error); };
    inner.onclose   = ()               => { this.onclose?.(); };
  }

  get sessionId(): string | undefined { return this.inner.sessionId; }
  set sessionId(value: string | undefined) { this.inner.sessionId = value; }

  get hasPerRequestStream(): boolean | undefined { return this.inner.hasPerRequestStream; }

  setProtocolVersion(version: string): void {
    this.inner.setProtocolVersion?.(version);
  }

  setSupportedProtocolVersions(versions: string[]): void {
    this.inner.setSupportedProtocolVersions?.(versions);
  }

  start(): Promise<void> { return this.inner.start(); }

  send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
    return this.inner.send(message, options);
  }

  close(): Promise<void> { return this.inner.close(); }

  private receive(message: JSONRPCMessage, extra?: MessageExtraInfo): void {
    if (requestsTaskNotifications(message) && !declaresTasksExtension(message)) {
      const error = new MissingRequiredClientCapabilityError(
        { requiredCapabilities: { extensions: { [TASKS_EXTENSION_ID]: {} } } },
        `task status notifications need the ${TASKS_EXTENSION_ID} extension in clientCapabilities`,
      );
      const response: JSONRPCMessage = {
        jsonrpc: "2.0",
        id:      (message as JSONRPCRequest).id,
        error:   { code: error.code, message: error.message, data: error.data },
      };
      void this.send(response).catch((cause: unknown) => {
        this.onerror?.(cause instanceof Error ? cause : new Error(String(cause)));
      });
      return;
    }
    this.onmessage?.(message, extra);
  }
}
