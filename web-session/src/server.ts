import { createServer, type Server } from "node:http";

import type { BrowserDriver } from "./driver.js";
import { errorText } from "./driver.js";
import { logError } from "./logger.js";

/**
 * The sidecar's HTTP surface (#205 scope: liveness + a real Browserless
 * handshake). Login and search endpoints arrive with #207/#208 and keep
 * this file's one-rule routing: parse, delegate, JSON out, never leak
 * secrets into responses or logs.
 *
 * `redact` sanitizes whatever the defensive catch below logs (the
 * production caller passes the Browserless-token redactor); it defaults to
 * identity so tests and future embedders need no token.
 */
export function createAppServer(
  driver: BrowserDriver,
  redact: (text: string) => string = (text) => text
): Server {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://internal");
    const send = (status: number, body: Record<string, unknown>) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };

    try {
      // Liveness: process only, no dependencies — the ECS health check path.
      if (req.method === "GET" && url.pathname === "/healthz") {
        return send(200, { status: "ok" });
      }

      // Readiness-flavored status: proves the Browserless account, token,
      // and proxy path actually work end to end.
      if (req.method === "GET" && url.pathname === "/status") {
        const handshake = await driver.handshake();
        if (handshake.ok) {
          return send(200, {
            status: "ok",
            browserless: { ok: true, userAgent: handshake.userAgent },
          });
        }
        return send(503, {
          status: "degraded",
          browserless: { ok: false, error: handshake.error },
        });
      }

      return send(404, {
        error: `no route: ${req.method ?? "?"} ${url.pathname}`,
      });
    } catch (error) {
      // Defensive: handlers above return errors in-band; anything thrown
      // here is a bug and must still answer JSON, not a dangling socket.
      // The message goes to the log only — the HTTP response stays generic
      // so no unexpected throw can ever echo a secret outward.
      const message = redact(errorText(error));
      logError({
        msg: "server: unhandled route error",
        path: url.pathname,
        error: message,
      });
      return send(500, { status: "error", error: "internal error" });
    }
  });
}
