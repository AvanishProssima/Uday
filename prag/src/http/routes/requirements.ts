import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { fromError } from "zod-validation-error";

import { errorBody } from "../errors.js";
import {
  CreateRequirementInputSchema,
  createRequirement,
  listRequirementsForLot,
  TransitionInputSchema,
  transitionRequirement,
} from "../../requirements/requirements.js";

const LOT_ID_SCHEMA = z.coerce.number().int().positive();

export function registerRequirementsRoute(
  app: FastifyInstance,
  pool: Pool
): void {
  app.post<{ Params: { lotId: string } }>(
    "/api/lots/:lotId/requirements",
    async (req, reply) => {
      const lotId = LOT_ID_SCHEMA.safeParse(req.params.lotId);
      const rawBody = z
        .record(z.string(), z.unknown())
        .safeParse(req.body ?? {});
      const parsed = CreateRequirementInputSchema.safeParse({
        ...(rawBody.success ? rawBody.data : {}),
        lotId: lotId.success ? lotId.data : -1,
      });
      if (!lotId.success || !parsed.success) {
        return reply.status(400).send({
          error: {
            type: "validation",
            message: !lotId.success
              ? "lotId must be a positive integer"
              : fromError(parsed.error).toString(),
          },
        });
      }
      const result = await createRequirement(pool, parsed.data);
      if (result.isErr()) {
        const { statusCode, payload } = errorBody(result.error);
        return reply.status(statusCode).send(payload);
      }
      return reply.status(201).send({ requirement: result.value });
    }
  );

  app.get<{ Params: { lotId: string } }>(
    "/api/lots/:lotId/requirements",
    async (req, reply) => {
      const lotId = LOT_ID_SCHEMA.safeParse(req.params.lotId);
      if (!lotId.success) {
        return reply.status(400).send({
          error: {
            type: "validation",
            message: "lotId must be a positive integer",
          },
        });
      }
      const requirements = await listRequirementsForLot(pool, lotId.data);
      return reply.send({ requirements });
    }
  );

  app.post("/api/requirements/transition", async (req, reply) => {
    const parsed = TransitionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          type: "validation",
          message: fromError(parsed.error).toString(),
        },
      });
    }
    const result = await transitionRequirement(pool, parsed.data);
    if (result.isErr()) {
      const { statusCode, payload } = errorBody(result.error);
      return reply.status(statusCode).send(payload);
    }
    return reply.send({ requirement: result.value });
  });
}
