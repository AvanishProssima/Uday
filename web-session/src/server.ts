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
          const solve = body.solve === undefined ? "auto" : body.solve;
          if (solve !== "auto" && solve !== "human") {
            return send(400, { error: "solve must be 'auto' or 'human'" });
          }
          // The mobile is USER data the caller (agent) collected — never a
          // deployment secret. Required on every start.
          const mobile = String(body.mobile ?? "").trim();
          if (!/^\d{8,15}$/.test(mobile)) {
            return send(400, {
              error:
                "missing or invalid mobile — provide the user's registered mobile number (8-15 digits)",
            });
          }
          return send(200, await relay.start({ solve, mobile }));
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
        const actions = parseFetchActions(body.actions);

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
            ? relay.withLoginSession((page) => runFetch(page, actions))
            : driver.withSession((page) => runFetch(page, actions)));
          return send(200, result);

          async function runFetch(
            page: PageHandle,
            actions: FetchAction[]
          ): Promise<Record<string, unknown>> {
            // A click that navigates destroys the page's execution context:
            // evaluate/text calls racing the transition reject with
            // "Execution context was destroyed" even though the action
            // SUCCEEDED. Every read after an action must tolerate that.
            const safeText = async (): Promise<string> => {
              try {
                return (await page.text()) ?? "";
              } catch {
                await page.waitFor(2_000);
                try {
                  return (await page.text()) ?? "";
                } catch {
                  return "";
                }
              }
            };
            await page.goto(parsed.toString());
            await page.waitFor(2_000);
            // JS-driven pages (IREPS's tender list, etc.) populate their
            // content AFTER load via XHR — poll until the text stabilizes
            // instead of a fixed sleep (bounded, so slow pages still return).
            let content = await safeText();
            for (let i = 0; i < 4 && content.length < 2_000; i++) {
              await page.waitFor(1_500);
              const next = await safeText();
              if (next === content) {
                break;
              }
              content = next;
            }
            // Form interaction AFTER the content settle: the actions run on
            // the fully-loaded page, then the post-action content is read.
            const applied: string[] = [];
            for (const action of actions) {
              try {
                if (action.kind === "fill") {
                  // JS-set with input+change events, NOT playwright's
                  // fill(): IREPS-class pages keep inputs HIDDEN until a
                  // toggle and fill() times out on hidden elements (the
                  // proto had to force-fill exactly this way). Events make
                  // the page's own change handlers see the value.
                  await page.evaluate(
                    `(() => { const el = document.querySelector(${JSON.stringify(action.selector)}); if (!el) throw new Error("no element for selector"); el.value = ${JSON.stringify(action.value)}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`
                  );
                } else {
                  // DOM-click the offsetParent-visible copy — pages embed
                  // duplicate controls and the first match is often hidden
                  // (the adapter's proven probe-step5c pattern).
                  await page.evaluate(
                    `(() => { const b = document.querySelectorAll(${JSON.stringify(action.selector)}); const v = Array.from(b).find(x => x.offsetParent) || b[0]; if (!v) throw new Error("no element for selector"); v.click(); })()`
                  );
                }
                applied.push(action.kind);
                await page.waitFor(2_500);
              } catch (error) {
                if (
                  /context was destroyed|navigation/i.test(errorText(error))
                ) {
                  // The click FIRED and navigated — that is the action
                  // working, not failing (live-proven: example.com's <a>).
                  applied.push(action.kind);
                  await page.waitFor(2_500);
                } else {
                  applied.push(`${action.kind}:failed`);
                }
              }
            }
            if (actions.length > 0) {
              content = await safeText();
              await page.waitFor(2_500);
              const settled = await safeText();
              if (settled.length > content.length) {
                content = settled;
              }
            }
            const title = await page.title().catch(() => "");
            const payload: Record<string, unknown> = {
              outcome: "ok",
              url: await page.url().catch(() => parsed.toString()),
              title,
              content,
              sessionUsed,
            };
            if (actions.length > 0) {
              payload.actionsApplied = applied;
            }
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
const MAX_FETCH_ACTIONS = 8;
const MAX_ACTION_STRING = 300;

export type FetchAction =
  | { kind: "fill"; selector: string; value: string }
  | { kind: "click"; selector: string };

/**
 * Parses the optional /fetch `actions` array (JS-driven pages need a fill or
 * click before their content exists). Anything malformed is DROPPED, not
 * fatal — a fetch with garbage actions still returns the plain page. Selectors
 * and values are length-capped; at most MAX_FETCH_ACTIONS run.
 */
function parseFetchActions(raw: unknown): FetchAction[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: FetchAction[] = [];
  for (const item of raw.slice(0, MAX_FETCH_ACTIONS)) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const kind =
      rec.type === "fill" ? "fill" : rec.type === "click" ? "click" : null;
    const selector = String(rec.selector ?? "").slice(0, MAX_ACTION_STRING);
    if (!kind || !selector) {
      continue;
    }
    if (kind === "fill") {
      const value = String(rec.value ?? "").slice(0, MAX_ACTION_STRING);
      if (!value) {
        continue;
      }
      out.push({ kind, selector, value });
    } else {
      out.push({ kind, selector });
    }
  }
  return out;
}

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
