import WebSocket from "ws";

/** A rendered document larger than this ends the connection. */
const MAX_MESSAGE_BYTES = 32 * 1024 * 1024;

export type DevtoolsEvent = {
  method: string;
  params: Record<string, unknown>;
  sessionId?: string;
};

export type DevtoolsConnection = {
  send(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<Record<string, unknown>>;
  on(listener: (event: DevtoolsEvent) => void): void;
  /** Resolves once the connection is gone, for whatever reason. */
  closed: Promise<void>;
  close(): void;
};

export type ConnectDevtools = (
  endpoint: string,
  headers: Record<string, string>,
  signal: AbortSignal,
) => Promise<DevtoolsConnection>;

type Message = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
  result?: Record<string, unknown>;
  error?: { message: string };
};

type Pending = {
  resolve: (result: Record<string, unknown>) => void;
  reject: (error: Error) => void;
};

/** A DevTools protocol connection to the browser itself, not to one page. */
export const connectDevtools: ConnectDevtools = (endpoint, headers, signal) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();

    const socket = new WebSocket(endpoint, {
      headers,
      maxPayload: MAX_MESSAGE_BYTES,
    });
    const pending = new Map<number, Pending>();
    const listeners: ((event: DevtoolsEvent) => void)[] = [];
    let nextId = 0;
    let markClosed: () => void;
    const closed = new Promise<void>((done) => (markClosed = done));

    const abort = () => {
      reject(signal.reason);
      socket.terminate();
    };
    signal.addEventListener("abort", abort, { once: true });

    socket.on("unexpected-response", (_request, response) => {
      reject(
        new Error(
          `Browserless error: ${response.statusCode} ${response.statusMessage}`,
        ),
      );
      socket.terminate();
    });

    // Kept for the life of the socket: an unhandled "error" would end the
    // process. "close" always follows and settles what is still waiting.
    socket.on("error", (error) => {
      reject(new Error("Browserless connection failed", { cause: error }));
    });

    socket.on("close", () => {
      signal.removeEventListener("abort", abort);
      for (const waiting of pending.values()) {
        waiting.reject(new Error("Browserless connection closed"));
      }
      pending.clear();
      markClosed();
    });

    socket.on("message", (data) => {
      const message = JSON.parse(data.toString()) as Message;

      if (message.id !== undefined) {
        const waiting = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) waiting?.reject(new Error(message.error.message));
        else waiting?.resolve(message.result ?? {});
        return;
      }

      if (!message.method) return;
      for (const listener of listeners) {
        listener({
          method: message.method,
          params: message.params ?? {},
          sessionId: message.sessionId,
        });
      }
    });

    socket.on("open", () => {
      // The signal covers the handshake only. From here the caller ends the
      // connection, after it has closed the browser: cutting the socket first
      // would release the requests that are still paused.
      signal.removeEventListener("abort", abort);
      resolve({
        send: (method, params = {}, sessionId) =>
          new Promise((done, fail) => {
            if (socket.readyState !== WebSocket.OPEN) {
              fail(new Error("Browserless connection closed"));
              return;
            }
            const id = ++nextId;
            pending.set(id, { resolve: done, reject: fail });
            socket.send(JSON.stringify({ id, method, params, sessionId }));
          }),
        on: (listener) => listeners.push(listener),
        closed,
        close: () => socket.close(),
      });
    });
  });
