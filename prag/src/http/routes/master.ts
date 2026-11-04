import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { fromError } from "zod-validation-error";

import { isMatchableKind, matchMasterValue } from "../../masterdata/match.js";
import { errorBody } from "../errors.js";

const MatchQuerySchema = z.object({
  name: z.string().min(1),
});

export function registerMasterRoute(app: FastifyInstance, pool: Pool): void {
  app.get<{ Params: { kind: string } }>(
    "/api/master/:kind/match",
    async (req, reply) => {
      const kind = req.params.kind;
      if (!isMatchableKind(kind)) {
        return reply.status(400).send({
          error: {
            type: "validation",
            message: `unknown master kind: ${kind}`,
          },
        });
      }
      const parsed = MatchQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            type: "validation",
            message: fromError(parsed.error).toString(),
          },
        });
      }
      const result = await matchMasterValue(pool, kind, parsed.data.name);
      if (result.isErr()) {
        const { statusCode, payload } = errorBody(result.error);
        return reply.status(statusCode).send(payload);
      }
      return reply.send(result.value);
    }
  );
}
