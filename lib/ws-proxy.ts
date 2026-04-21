/**
 * Shared WebSocket proxy logic used by both dev (server.ts) and prod (server.prod.mjs) servers.
 *
 * Proxies a client WebSocket connection to an upstream gateway,
 * buffering messages during upstream connection and forwarding close codes.
 */

import { type IncomingMessage } from "http";
import type { Duplex } from "stream";
import { RawData, WebSocket, WebSocketServer } from "ws";
import { createLogger } from "./logger";

const proxyLog = createLogger("WS Proxy");

const MAX_BUFFERED_MESSAGES = 100;
const UPSTREAM_CONNECT_TIMEOUT_MS = 15_000;

function isForwardableCloseCode(code: number) {
  return (
    code === 1000 ||
    (code >= 1001 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) ||
    (code >= 3000 && code <= 4999)
  );
}

function proxyWebSocket(
  clientWs: WebSocket,
  gatewayUrl: string,
  forwardedOrigin?: string,
) {
  const upstream = forwardedOrigin
    ? new WebSocket(gatewayUrl, { headers: { Origin: forwardedOrigin } })
    : new WebSocket(gatewayUrl);
  const bufferedMessages: Array<{ data: RawData; isBinary: boolean }> = [];

  const connectTimeout = setTimeout(() => {
    if (upstream.readyState === WebSocket.CONNECTING) {
      proxyLog.error("upstream connection timeout");
      bufferedMessages.length = 0;
      upstream.terminate();
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(1011, "Gateway connection timeout");
      }
    }
  }, UPSTREAM_CONNECT_TIMEOUT_MS);

  upstream.on("open", () => {
    clearTimeout(connectTimeout);
    for (const message of bufferedMessages) {
      upstream.send(message.data, { binary: message.isBinary });
    }
    bufferedMessages.length = 0;
  });

  upstream.on("message", (data, isBinary) => {
    try {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(data, { binary: isBinary });
      }
    } catch (err) {
      proxyLog.error("send to client failed:", (err as Error).message);
    }
  });

  upstream.on("close", (code, reason) => {
    if (clientWs.readyState === WebSocket.OPEN) {
      const textReason = reason.toString();
      if (isForwardableCloseCode(code)) {
        clientWs.close(code, textReason);
      } else {
        clientWs.close();
      }
    }
  });

  upstream.on("error", (err) => {
    proxyLog.error("upstream error:", err.message);
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.close(1011, "Gateway connection error");
    }
  });

  clientWs.on("message", (data, isBinary) => {
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data, { binary: isBinary });
      return;
    }
    if (
      upstream.readyState === WebSocket.CONNECTING &&
      bufferedMessages.length < MAX_BUFFERED_MESSAGES
    ) {
      bufferedMessages.push({ data, isBinary });
    }
  });

  clientWs.on("close", () => {
    clearTimeout(connectTimeout);
    bufferedMessages.length = 0;
    if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
      upstream.close();
    }
  });

  clientWs.on("error", (err) => {
    proxyLog.error("client error:", err.message);
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.close();
    }
  });
}

/** Validate WebSocket upgrade origin against effective host headers (proxy-aware). */
function checkOrigin(req: IncomingMessage, socket: Duplex): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;

  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    proxyLog.warn(`Rejected WS upgrade: invalid origin ${origin}`);
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return false;
  }

  const rawForwardedHost = req.headers["x-forwarded-host"];
  const forwardedHost =
    typeof rawForwardedHost === "string"
      ? rawForwardedHost
      : Array.isArray(rawForwardedHost)
        ? rawForwardedHost.join(",")
        : "";

  const expectedHosts = new Set<string>();
  const directHost = req.headers.host;
  if (directHost) expectedHosts.add(directHost);
  if (forwardedHost) {
    for (const h of forwardedHost.split(",").map((s) => s.trim()).filter(Boolean)) {
      expectedHosts.add(h);
    }
  }

  if (expectedHosts.size === 0) return true;
  if (!expectedHosts.has(originHost)) {
    proxyLog.warn(
      `Rejected WS upgrade: origin ${originHost} not in expected hosts [${Array.from(expectedHosts).join(", ")}]`,
    );
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return false;
  }

  return true;
}

/**
 * Attach a WebSocket proxy to an HTTP server.
 * Intercepts upgrade requests to `path` and proxies them to `gatewayUrl`.
 */
export function attachWsProxy(
  server: import("http").Server,
  gatewayUrl: string,
  path = "/api/gateway",
) {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    if (!req.url) return;
    const parsed = new URL(req.url, "http://localhost");
    if (parsed.pathname !== path) return;

    if (!checkOrigin(req, socket)) return;

    const upstreamOverride = parsed.searchParams.get("upstream")?.trim();
    const effectiveGatewayUrl = upstreamOverride || gatewayUrl;

    wss.handleUpgrade(req, socket as Duplex, head, (clientWs) => {
      const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      proxyWebSocket(clientWs, effectiveGatewayUrl, originHeader);
    });
  });

  wss.on("error", (err) => {
    proxyLog.error("server error:", err.message);
  });
}
