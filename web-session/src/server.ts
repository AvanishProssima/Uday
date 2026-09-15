import { createServer, type Server } from "node:http";

import type { BrowserDriver, PageHandle } from "./driver.js";
import { errorText } from "./driver.js";
import { type LoginRelay, type LoginStatus } from "./login.js";
import { logError } from "./logger.js";

/**
 * The sidecar's HTTP surface: liveness + Browserless handshake (#205) and
 * the login-relay endpoints (#207). One-rule routing: parse, delegate, JSON
 * out; secrets never leak into responses or logs.
 */
export function createAppServer(
  driver: BrowserDriver,
  relays: Map<string, LoginRelay>
): Server {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://internal");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };

    try {
      if (req.method === "GET" && url.pathname === "/healthz") {
        return send(200, { status: "ok" });
      }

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

      // ---- login relay (#207) --------------------------------------------
      const relayFor = (site: string | null): LoginRelay | null =>
        site ? (relays.get(site) ?? null) : null;

      if (req.method === "GET" && url.pathname === "/login/status") {
        const relay = relayFor(url.searchParams.get("site"));
        if (!relay) {
          return send(404, { error: "unknown site" });
        }
        // verify() is a no-op unless the stored state says logged_in; it
        // converts a silently-dead session into state=expired.
        const status: LoginStatus = await relay.verify();
        return send(200, status);
      }

      if (
        req.method === "POST" &&
        (url.pathname === "/login/start" ||
          url.pathname === "/login/captcha" ||
          url.pathname === "/login/otp")
      ) {
        // The pinned client sends `site` in the JSON BODY (query is only a
        // convenience for curl) — read the body first, then resolve.
        const body = await readJsonBody(req);
        const site = String(body.site ?? url.searchParams.get("site") ?? "");
        if (!site) {
          return send(400, { error: "missing site" });
        }
        const relay = relayFor(site);
        if (!relay) {
          return send(404, { error: "unknown site" });
        }
        // Login outcomes are ALWAYS 200 + typed state — the client contract
        // has no error schema for these routes, and a non-2xx would throw
        // client-side instead of surfacing the state to the agent.
        if (url.pathname === "/login/start") {
          return send(200, await relay.start());
        }
        if (url.pathname === "/login/captcha") {
          const captchaText = String(body.captchaText ?? "");
          if (!captchaText) {
            return send(400, { error: "missing captchaText" });
          }
          return send(200, await relay.submitCaptcha(captchaText));
        }
        const otp = String(body.otp ?? "");
        if (!/^\d{4,6}$/.test(otp)) {
          return send(400, { error: "otp must be 4-6 digits" });
        }
        return send(200, await relay.submitOtp(otp));
      }

      // ---- fetch (#208) — any URL through a real browser session --------
      if (req.method === "POST" && url.pathname === "/fetch") {
        const body = await readJsonBody(req);
        const rawUrl = String(body.url ?? "");
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          return send(400, { outcome: "error", error: "invalid url" });
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return send(400, { outcome: "error", error: "only http(s) urls" });
        }
        const wantScreenshot = body.screenshot === true;

        // Hydrate the stored session when the URL belongs to a configured
        // site that has one; otherwise a bare session (the fetch itself runs
        // from Browserless's egress, never from inside the VPC).
        const relay = [...relays.values()].find(
          (r) =>
            r.hasSession() &&
            (parsed.hostname === r.domain ||
              parsed.hostname.endsWith(`.${r.domain}`))
        );
        const sessionUsed = relay !== undefined;
        try {
          const result = await (relay
            ? relay.withLoginSession(runFetch)
            : driver.withSession((page) => runFetch(page)));
          return send(200, result);

          async function runFetch(
            page: PageHandle
          ): Promise<Record<string, unknown>> {
            await page.goto(parsed.toString());
            await page.waitFor(2_000);
            const [title, content] = await Promise.all([
              page.title(),
              page.text(),
            ]);
            const payload: Record<string, unknown> = {
              outcome: "ok",
              url: await page.url(),
              title,
              content,
              sessionUsed,
            };
            if (wantScreenshot) {
              const png = await page.screenshot();
              payload.screenshot = {
                mimeType: "image/png",
                data: png.toString("base64"),
              };
            }
            return payload;
          }
        } catch (error) {
          return send(200, {
            outcome: "error",
            error: errorText(error),
          });
        }
      }

      return send(404, {
        error: `no route: ${req.method ?? "?"} ${url.pathname}`,
      });
    } catch (error) {
      // The message goes to the log only — the HTTP response stays generic
      // so no unexpected throw can ever echo a secret outward.
      const message = errorText(error);
      logError({
        msg: "server: unhandled route error",
        path: url.pathname,
        error: message,
      });
      return send(500, { status: "error", error: "internal error" });
    }
  });
}

const MAX_BODY_BYTES = 8 * 1024;

function readJsonBody(
  req: NodeJS.ReadableStream & { destroy?: () => void }
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("body too large"));
        req.destroy?.();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}
