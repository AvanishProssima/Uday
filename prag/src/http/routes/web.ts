import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import {
  approveAction,
  parseActionRow,
  rejectAction,
  revisePendingAction,
} from "../../actions/service.js";
import {
  createRequirement,
  listRequirementsForLots,
  transitionRequirement,
  type RequirementRow,
} from "../../requirements/requirements.js";
import { errorBody } from "../errors.js";
import {
  hasValidSession,
  loginMatches,
  sessionCookieHeader,
} from "../../web/auth.js";
import { editableEntries, mergeFormUpdates } from "../../web/forms.js";
import type { PragConfig } from "../../config.js";
import { appLogger } from "../../logger.js";

/**
 * The operator UI (ticket #350): server-rendered HTML + plain form POSTs —
 * no client framework, no build chain. Every route requires the session
 * cookie except /login and /healthz (the JSON API keeps its own contract;
 * its hardening rides T15).
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function layout(title: string, body: string, nav = true): string {
  const navBar = nav
    ? `<nav class="nav"><a href="/">Projects</a> · <a href="/queue">Approval queue</a></nav>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — prag</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 60rem; padding: 0 1rem; color: #1a1a1a; }
  .nav { margin-bottom: 1.5rem; color: #555; }
  table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
  th, td { border: 1px solid #ddd; padding: 0.4rem 0.6rem; text-align: left; vertical-align: top; }
  th { background: #f4f4f4; }
  .card { border: 1px solid #ddd; border-radius: 6px; padding: 1rem; margin: 1rem 0; }
  .quote { color: #555; font-style: italic; }
  .old { color: #a33; text-decoration: line-through; }
  .new { color: #161; font-weight: 600; }
  button { padding: 0.3rem 0.9rem; margin-right: 0.4rem; cursor: pointer; }
  .approve { background: #e6f4e6; }
  .reject { background: #f4e6e6; }
  input, select { padding: 0.3rem; width: 100%; box-sizing: border-box; }
  .error { border: 1px solid #c33; background: #fdecec; padding: 0.8rem; margin: 1rem 0; }
  .muted { color: #777; }
</style>
</head>
<body>
${navBar}
<h1>${escapeHtml(title)}</h1>
${body}
</body>
</html>`;
}

function renderItems(
  items: {
    label: string;
    oldValue?: string;
    newValue: string;
    quote?: string;
  }[]
): string {
  const rows = items
    .map(
      (item) => `<tr>
  <td>${escapeHtml(item.label)}</td>
  <td>${item.oldValue === undefined ? "—" : `<span class="old">${escapeHtml(item.oldValue)}</span>`}</td>
  <td><span class="new">${escapeHtml(item.newValue)}</span></td>
  <td>${item.quote === undefined ? "" : `<span class="quote">“${escapeHtml(item.quote)}”</span>`}</td>
</tr>`
    )
    .join("\n");
  return `<table><thead><tr><th>Field</th><th>Old</th><th>New</th><th>Source quote</th></tr></thead><tbody>${rows}</tbody></table>`;
}

type ActionCard = {
  id: number;
  actionType: string;
  rendering: {
    title: string;
    items: {
      label: string;
      oldValue?: string;
      newValue: string;
      quote?: string;
    }[];
  };
  proposedBy: string;
  createdAt: Date;
};

function actionCardHtml(action: ActionCard, editSpecs: boolean): string {
  return `<div class="card" id="action-${String(action.id)}">
<h3>${escapeHtml(action.rendering.title)}</h3>
<p class="muted">#${String(action.id)} · ${escapeHtml(action.actionType)} · proposed by ${escapeHtml(action.proposedBy)}</p>
${renderItems(action.rendering.items)}
<form method="post" action="/actions/${String(action.id)}/approve">
  <button class="approve" type="submit">Approve</button>
</form>
<form method="post" action="/actions/${String(action.id)}/reject" style="display:inline">
  <button class="reject" type="submit">Reject</button>
</form>
${editSpecs ? `<a href="/actions/${String(action.id)}/edit">Edit before approving</a>` : ""}
</div>`;
}

export function registerWebRoute(
  app: FastifyInstance,
  pool: Pool,
  config: PragConfig
): void {
  // Scoped plugin: the session hook applies to these routes only — /healthz
  // and the JSON API keep their own contracts.
  app.register(async function web(webApp: FastifyInstance): Promise<void> {
    webApp.addHook("preHandler", async (req, reply) => {
      if (req.url === "/login" || req.url.startsWith("/login?")) {
        return;
      }
      if (!hasValidSession(req.headers.cookie, config.operatorToken)) {
        return reply.redirect("/login");
      }
    });

    webApp.get("/login", async (_req, reply) => {
      const form = `<form method="post" action="/login">
  <label>Operator token<br><input type="password" name="token" autofocus></label><br><br>
  <button type="submit">Sign in</button>
</form>`;
      return reply.type("text/html").send(layout("Sign in", form, false));
    });

    webApp.post("/login", async (req, reply) => {
      const body = z
        .object({ token: z.string().optional() })
        .safeParse(req.body);
      const presented = body.success ? (body.data.token ?? "") : "";
      if (!loginMatches(presented, config.operatorToken)) {
        appLogger().warn("failed operator login attempt");
        const form = `<div class="error">Invalid token.</div>
<form method="post" action="/login">
  <label>Operator token<br><input type="password" name="token" autofocus></label><br><br>
  <button type="submit">Sign in</button>
</form>`;
        return reply
          .code(401)
          .type("text/html")
          .send(layout("Sign in", form, false));
      }
      return reply
        .header("set-cookie", sessionCookieHeader(config.operatorToken))
        .redirect("/");
    });

    webApp.get("/", async (_req, reply) => {
      const projects = await pool.query<{
        id: number;
        name: string;
        po_number: string;
        status: string;
      }>("SELECT id, name, po_number, status FROM projects ORDER BY id DESC");
      const pending = await pool.query<{
        project_id: number | null;
        count: string;
      }>(
        `SELECT project_id, count(*) AS count FROM pending_actions
         WHERE status = 'pending' GROUP BY project_id`
      );
      const pendingByProject = new Map(
        pending.rows.map((row) => [row.project_id, Number(row.count)])
      );
      const rows = projects.rows
        .map(
          (row) => `<tr>
  <td><a href="/projects/${String(row.id)}">${escapeHtml(row.name)}</a></td>
  <td>${escapeHtml(row.po_number)}</td>
  <td>${escapeHtml(row.status)}</td>
  <td>${pendingByProject.get(row.id) === undefined ? "" : `${String(pendingByProject.get(row.id) ?? 0)} pending`}</td>
</tr>`
        )
        .join("\n");
      const unassigned = pendingByProject.get(null);
      return reply.type("text/html").send(
        layout(
          "Projects",
          `<table><thead><tr><th>Project</th><th>PO/LoA No.</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table>
${unassigned === undefined ? "" : `<p><a href="/queue">${String(unassigned)} pending action(s) awaiting a project</a></p>`}`
        )
      );
    });

    webApp.get("/queue", async (_req, reply) => {
      const res = await pool.query(
        `SELECT * FROM pending_actions WHERE status = 'pending' ORDER BY id ASC`
      );
      // id ASC is dependencies-first in practice: the proposal builders
      // create master-value actions before the actions that reference them.
      const cards = res.rows
        .map((row) => parseActionRow(row))
        .filter((row) => row !== null)
        .map((row) =>
          actionCardHtml(
            {
              id: row.id,
              actionType: row.actionType,
              rendering: row.rendering,
              proposedBy: row.proposedBy,
              createdAt: row.createdAt,
            },
            true
          )
        )
        .join("\n");
      return reply
        .type("text/html")
        .send(
          layout(
            "Approval queue",
            cards === "" ? "<p>No pending actions.</p>" : cards
          )
        );
    });

    webApp.get<{ Params: { id: string } }>(
      "/projects/:id",
      async (req, reply) => {
        const id = z.coerce.number().int().positive().safeParse(req.params.id);
        if (!id.success) {
          return reply
            .type("text/html")
            .code(400)
            .send(layout("Bad request", "<p>Invalid project id.</p>"));
        }
        const project = await pool.query<Record<string, unknown>>(
          "SELECT * FROM projects WHERE id = $1",
          [id.data]
        );
        const p = project.rows[0];
        if (p === undefined) {
          return reply
            .type("text/html")
            .code(404)
            .send(layout("Not found", "<p>Project not found.</p>"));
        }
        const lots = await pool.query<Record<string, unknown>>(
          "SELECT id, seq, quantity_rmpu, start_date, end_date, status FROM lots WHERE project_id = $1 ORDER BY seq",
          [id.data]
        );
        const changes = await pool.query<Record<string, unknown>>(
          `SELECT c.sr_no, c.field, c.old_value, c.new_value, c.quote, c.applied_at
           FROM changes c WHERE c.project_id = $1 ORDER BY c.sr_no`,
          [id.data]
        );
        const pending = await pool.query(
          `SELECT * FROM pending_actions
           WHERE project_id = $1 AND status = 'pending' ORDER BY id ASC`,
          [id.data]
        );
        const docTypes = await pool.query<{ id: number; name: string }>(
          "SELECT id, name FROM document_types ORDER BY name"
        );
        const departments = await pool.query<{ id: number; name: string }>(
          "SELECT id, name FROM departments ORDER BY name"
        );
        const docTypeOptions = docTypes.rows
          .map(
            (dt) =>
              `<option value="${String(dt.id)}">${escapeHtml(dt.name)}</option>`
          )
          .join("");
        const departmentOptions = departments.rows
          .map(
            (d) =>
              `<option value="${String(d.id)}">${escapeHtml(d.name)}</option>`
          )
          .join("");
        // One batched fetch for every lot of the project (GEN14): grouped
        // in-process below.
        const lotIds = lots.rows.map((lot) => Number(lot["id"]));
        const requirementsByLot = new Map<number, RequirementRow[]>();
        for (const requirement of await listRequirementsForLots(pool, lotIds)) {
          const existing = requirementsByLot.get(requirement.lotId) ?? [];
          existing.push(requirement);
          requirementsByLot.set(requirement.lotId, existing);
        }
        const requirementBlocks: string[] = [];
        for (const lot of lots.rows) {
          const lotId = Number(lot["id"]);
          const requirements = requirementsByLot.get(lotId) ?? [];
          const requirementRows = requirements
            .map(
              (requirement) => `<tr>
  <td>${escapeHtml(requirement.source)}</td>
  <td>${escapeHtml(
    docTypes.rows.find((dt) => dt.id === requirement.documentTypeId)?.name ??
      `#${String(requirement.documentTypeId)}`
  )}</td>
  <td>${requirement.departmentId === null ? "—" : escapeHtml(departments.rows.find((d) => d.id === requirement.departmentId)?.name ?? `#${String(requirement.departmentId)}`)}</td>
  <td>${escapeHtml(requirement.status)}</td>
  <td>${requirement.documentId === null ? "—" : `doc #${String(requirement.documentId)}`}</td>
  <td>${
    requirement.status === "requested"
      ? `<form method="post" action="/requirements/${String(requirement.id)}/transition" style="display:inline"><input type="hidden" name="toStatus" value="sourced"><button type="submit">Mark sourced</button></form>`
      : requirement.status === "sourced"
        ? `<form method="post" action="/requirements/${String(requirement.id)}/transition" style="display:inline"><input type="hidden" name="toStatus" value="attached"><button type="submit">Attach</button></form>`
        : "✓"
  }</td>
</tr>`
            )
            .join("\n");
          requirementBlocks.push(`<div class="card">
<h4>Lot ${String(lot["seq"])} — document requirements</h4>
${requirementRows === "" ? "<p class='muted'>None requested yet.</p>" : `<table><thead><tr><th>Source</th><th>Document type</th><th>Department</th><th>Status</th><th>Document</th><th></th></tr></thead><tbody>${requirementRows}</tbody></table>`}
<form method="post" action="/lots/${String(lotId)}/requirements">
  <select name="documentTypeId">${docTypeOptions}</select>
  <select name="source"><option value="upload">upload</option><option value="email">email</option></select>
  <select name="departmentId">${departmentOptions}<option value="">— (upload)</option></select>
  <button type="submit">Add requirement</button>
</form>
</div>`);
        }
        const lotRows = lots.rows
          .map(
            (lot) => `<tr>
  <td>${String(lot["seq"])}</td>
  <td>${String(lot["quantity_rmpu"])}</td>
  <td>${lot["start_date"] === null ? "—" : escapeHtml(String(lot["start_date"]))}</td>
  <td>${lot["end_date"] === null ? "—" : escapeHtml(String(lot["end_date"]))}</td>
  <td>${escapeHtml(String(lot["status"]))}</td>
</tr>`
          )
          .join("\n");
        const changeRows = changes.rows
          .map(
            (change) => `<tr>
  <td>${String(change["sr_no"])}</td>
  <td>${escapeHtml(String(change["field"]))}</td>
  <td><span class="old">${change["old_value"] === null ? "—" : escapeHtml(JSON.stringify(change["old_value"]))}</span></td>
  <td><span class="new">${escapeHtml(JSON.stringify(change["new_value"]))}</span></td>
  <td>${change["quote"] === null ? "" : `<span class="quote">“${escapeHtml(String(change["quote"]))}”</span>`}</td>
  <td>${escapeHtml(String(change["applied_at"]))}</td>
</tr>`
          )
          .join("\n");
        const pendingCards = pending.rows
          .map((row) => parseActionRow(row))
          .filter((row) => row !== null)
          .map((row) =>
            actionCardHtml(
              {
                id: row.id,
                actionType: row.actionType,
                rendering: row.rendering,
                proposedBy: row.proposedBy,
                createdAt: row.createdAt,
              },
              true
            )
          )
          .join("\n");
        const body = `
<h2>PO/LoA ${escapeHtml(String(p["po_number"]))} <span class="muted">(${escapeHtml(String(p["status"]))})</span></h2>
<p>Start ${escapeHtml(String(p["start_date"]))} · End ${p["po_end_date"] === null ? "—" : escapeHtml(String(p["po_end_date"]))} · ${p["total_value_paise"] === null ? "value —" : `₹${(Number(p["total_value_paise"]) / 100).toLocaleString("en-IN")}`}</p>
<p>${p["description"] === null ? "" : escapeHtml(String(p["description"]))}</p>
<h3>Lots</h3>
<table><thead><tr><th>Seq</th><th>Quantity (RMPUs)</th><th>Start</th><th>End</th><th>Status</th></tr></thead><tbody>${lotRows}</tbody></table>
${requirementBlocks.join("\n")}
<h3>Pending actions</h3>
${pendingCards === "" ? "<p>Nothing pending.</p>" : pendingCards}
<h3>Change log</h3>
<table><thead><tr><th>Sr.</th><th>Field</th><th>Old</th><th>New</th><th>Quote</th><th>Applied</th></tr></thead><tbody>${changeRows}</tbody></table>`;
        return reply.type("text/html").send(layout(String(p["name"]), body));
      }
    );

    webApp.get<{ Params: { id: string } }>(
      "/actions/:id/edit",
      async (req, reply) => {
        const id = z.coerce.number().int().positive().safeParse(req.params.id);
        if (!id.success) {
          return reply
            .type("text/html")
            .code(400)
            .send(layout("Bad request", "<p>Invalid action id.</p>"));
        }
        const res = await pool.query(
          "SELECT * FROM pending_actions WHERE id = $1",
          [id.data]
        );
        const parsedAction = parseActionRow(res.rows[0]);
        if (parsedAction === null) {
          return reply
            .type("text/html")
            .code(404)
            .send(layout("Not found", "<p>Action not found.</p>"));
        }
        if (parsedAction.status !== "pending") {
          return reply
            .type("text/html")
            .code(409)
            .send(
              layout(
                "Not editable",
                `<p>Action is ${escapeHtml(parsedAction.status)}.</p>`
              )
            );
        }
        const payloadRecord = isRecord(parsedAction.payload)
          ? parsedAction.payload
          : {};
        const entries = editableEntries(parsedAction.actionType, payloadRecord);
        const inputs = entries
          .map((spec) => {
            const field =
              spec.kind === "select"
                ? `<select name="${escapeHtml(spec.name)}">${(spec.options ?? []).map((option) => `<option${option === spec.value ? " selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select>`
                : `<input type="${spec.kind === "number" ? "number" : spec.kind === "text" ? "text" : "date"}" step="any" name="${escapeHtml(spec.name)}" value="${escapeHtml(spec.value)}">`;
            return `<label>${escapeHtml(spec.label)}<br>${field}</label><br>`;
          })
          .join("\n");
        const form = `<div class="card">
<h3>${escapeHtml(parsedAction.rendering.title)}</h3>
<p class="muted">Correct any value, then save — the corrected payload is what approval applies.</p>
<form method="post" action="/actions/${String(id.data)}/edit">
${inputs}
<button type="submit">Save corrections</button>
</form>
<p><a href="/queue">Back to the queue without saving</a></p>
</div>`;
        return reply.type("text/html").send(layout("Edit action", form));
      }
    );

    webApp.post<{ Params: { id: string } }>(
      "/actions/:id/edit",
      async (req, reply) => {
        const id = z.coerce.number().int().positive().safeParse(req.params.id);
        if (!id.success) {
          return reply
            .type("text/html")
            .code(400)
            .send(layout("Bad request", "<p>Invalid action id.</p>"));
        }
        const body = z.record(z.string(), z.string()).safeParse(req.body ?? {});
        const form = body.success ? body.data : {};
        const res = await pool.query(
          "SELECT * FROM pending_actions WHERE id = $1",
          [id.data]
        );
        const parsedAction = parseActionRow(res.rows[0]);
        if (parsedAction === null || parsedAction.status !== "pending") {
          return reply
            .type("text/html")
            .code(409)
            .send(layout("Not editable", "<p>Action is not pending.</p>"));
        }
        const payloadRecord = isRecord(parsedAction.payload)
          ? parsedAction.payload
          : {};
        const entries = editableEntries(parsedAction.actionType, payloadRecord);
        const merged = mergeFormUpdates(payloadRecord, entries, form);
        const result = await revisePendingAction(pool, id.data, merged);
        if (result.isErr()) {
          const { statusCode, payload } = errorBody(result.error);
          return reply
            .type("text/html")
            .code(statusCode)
            .send(
              layout(
                "Edit rejected",
                `<div class="error">${escapeHtml(payload.error.message)}</div><p><a href="/actions/${String(id.data)}/edit">Back to the form</a></p>`
              )
            );
        }
        return reply.redirect("/queue");
      }
    );

    webApp.post<{ Params: { lotId: string } }>(
      "/lots/:lotId/requirements",
      async (req, reply) => {
        const lotId = z.coerce
          .number()
          .int()
          .positive()
          .safeParse(req.params.lotId);
        const body = z.record(z.string(), z.string()).safeParse(req.body ?? {});
        if (!lotId.success || !body.success) {
          return reply
            .type("text/html")
            .code(400)
            .send(layout("Bad request", "<p>Invalid requirement form.</p>"));
        }
        const departmentId =
          body.data["departmentId"] === undefined ||
          body.data["departmentId"] === ""
            ? undefined
            : Number(body.data["departmentId"]);
        const result = await createRequirement(pool, {
          lotId: lotId.data,
          documentTypeId: Number(body.data["documentTypeId"] ?? 0),
          source: body.data["source"] === "email" ? "email" : "upload",
          departmentId,
        });
        if (result.isErr()) {
          const { statusCode, payload } = errorBody(result.error);
          return reply
            .type("text/html")
            .code(statusCode)
            .send(
              layout(
                "Requirement rejected",
                `<div class="error">${escapeHtml(payload.error.message)}</div>`
              )
            );
        }
        return reply.redirect("/queue");
      }
    );

    webApp.post<{ Params: { id: string } }>(
      "/requirements/:id/transition",
      async (req, reply) => {
        const id = z.coerce.number().int().positive().safeParse(req.params.id);
        const body = z.record(z.string(), z.string()).safeParse(req.body ?? {});
        if (!id.success || !body.success) {
          return reply
            .type("text/html")
            .code(400)
            .send(layout("Bad request", "<p>Invalid transition form.</p>"));
        }
        const result = await transitionRequirement(pool, {
          requirementId: id.data,
          toStatus:
            body.data["toStatus"] === "attached" ? "attached" : "sourced",
        });
        if (result.isErr()) {
          const { statusCode, payload } = errorBody(result.error);
          return reply
            .type("text/html")
            .code(statusCode)
            .send(
              layout(
                "Transition rejected",
                `<div class="error">${escapeHtml(payload.error.message)}</div>`
              )
            );
        }
        return reply.redirect("/queue");
      }
    );

    const decideRoute = (path: "approve" | "reject"): void => {
      webApp.post<{ Params: { id: string } }>(
        `/actions/:id/${path}`,
        async (req, reply) => {
          const id = z.coerce
            .number()
            .int()
            .positive()
            .safeParse(req.params.id);
          if (!id.success) {
            return reply
              .type("text/html")
              .code(400)
              .send(layout("Bad request", "<p>Invalid action id.</p>"));
          }
          const result =
            path === "approve"
              ? await approveAction(pool, id.data, "operator")
              : await rejectAction(pool, id.data, "operator");
          if (result.isErr()) {
            const { statusCode, payload } = errorBody(result.error);
            return reply
              .type("text/html")
              .code(statusCode)
              .send(
                layout(
                  "Decision failed",
                  `<div class="error">${escapeHtml(payload.error.message)}</div><p><a href="/queue">Back to the queue</a></p>`
                )
              );
          }
          return reply.redirect("/queue");
        }
      );
    };
    decideRoute("approve");
    decideRoute("reject");
  });
}
