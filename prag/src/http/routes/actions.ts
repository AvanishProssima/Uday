import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { fromError } from "zod-validation-error";

import {
  approveAction,
  getAction,
  listActions,
  proposeAction,
  rejectAction,
} from "../../actions/service.js";
import {
  ACTION_STATUSES,
  ACTION_TYPES,
  type ActionError,
} from "../../actions/types.js";

const ProposeBodySchema = z.object({
  actionType: z.enum(ACTION_TYPES),
  payload: z.unknown(),
  idempotencyKey: z.string().min(1).optional(),
  proposedBy: z.string().min(1).optional(),
});

const DecideBodySchema = z.object({
  decidedBy: z.string().min(1),
});

const ListQuerySchema = z.object({
  status: z.enum(ACTION_STATUSES).optional(),
  projectId: z.coerce.number().int().positive().optional(),
});

const ID_SCHEMA = z.coerce.number().int().positive();

const STATUS_FOR_ERROR: Record<ActionError["type"], number> = {
  validation: 400,
  not_found: 404,
  conflict: 409,
  apply_failed: 409,
  storage: 500,
};

function errorBody(error: ActionError): {
  statusCode: number;
  payload: { error: ActionError };
} {
  return {
    statusCode: STATUS_FOR_ERROR[error.type],
    payload: { error },
  };
}

export function registerActionsRoute(app: FastifyInstance, pool: Pool): void {
  app.post("/api/actions", async (req, reply) => {
    const parsed = ProposeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          type: "validation",
          message: `invalid request body: ${fromError(parsed.error).toString()}`,
        },
      });
    }
    const result = await proposeAction(pool, parsed.data);
    if (result.isErr()) {
      const { statusCode, payload } = errorBody(result.error);
      return reply.status(statusCode).send(payload);
    }
    return reply.status(201).send({ action: result.value });
  });

  app.get("/api/actions", async (req, reply) => {
    const parsed = ListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          type: "validation",
          message: fromError(parsed.error).toString(),
        },
      });
    }
    const actions = await listActions(pool, parsed.data);
    return reply.send({ actions });
  });

  app.get<{ Params: { id: string } }>(
    "/api/actions/:id",
    async (req, reply) => {
      const id = ID_SCHEMA.safeParse(req.params.id);
      if (!id.success) {
        return reply.status(400).send({
          error: {
            type: "validation",
            message: "id must be a positive integer",
          },
        });
      }
      const action = await getAction(pool, id.data);
      if (action === null) {
        return reply.status(404).send({
          error: { type: "not_found", message: `action ${id.data} not found` },
        });
      }
      return reply.send({ action });
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/actions/:id/approve",
    async (req, reply) => {
      const id = ID_SCHEMA.safeParse(req.params.id);
      const body = DecideBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        return reply.status(400).send({
          error: {
            type: "validation",
            message: "id must be a positive integer and decidedBy is required",
          },
        });
      }
      const result = await approveAction(pool, id.data, body.data.decidedBy);
      if (result.isErr()) {
        const { statusCode, payload } = errorBody(result.error);
        return reply.status(statusCode).send(payload);
      }
      return reply.send({ action: result.value.action });
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/actions/:id/reject",
    async (req, reply) => {
      const id = ID_SCHEMA.safeParse(req.params.id);
      const body = DecideBodySchema.safeParse(req.body);
      if (!id.success || !body.success) {
        return reply.status(400).send({
          error: {
            type: "validation",
            message: "id must be a positive integer and decidedBy is required",
          },
        });
      }
      const result = await rejectAction(pool, id.data, body.data.decidedBy);
      if (result.isErr()) {
        const { statusCode, payload } = errorBody(result.error);
        return reply.status(statusCode).send(payload);
      }
      return reply.send({ action: result.value });
    }
  );
}
