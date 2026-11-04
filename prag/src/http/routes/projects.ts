import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { fromError } from "zod-validation-error";

import { errorBody } from "../errors.js";
import { completeStructured, type LlmConfig } from "../../llm/adapter.js";
import {
  PoExtractionSchema,
  SYSTEM_PROMPT,
  poExtractionPrompt,
} from "../../extraction/po.js";
import {
  ProposeFromPoInputSchema,
  proposeProjectFromPo,
} from "../../extraction/propose.js";
import {
  MA_SYSTEM_PROMPT,
  MaExtractionSchema,
  maExtractionPrompt,
} from "../../extraction/ma.js";
import {
  ProposeMaInputSchema,
  proposeMaAmendment,
  resolveProjectForMa,
} from "../../extraction/ma_flow.js";

const DocumentRefSchema = z.object({
  id: z.number().int().positive(),
  doc_kind: z.string(),
  needs_ocr: z.boolean(),
  extracted_text: z.string().nullable(),
});

export type ExtractorFactory = () => LlmConfig;

export function registerProjectsRoute(
  app: FastifyInstance,
  pool: Pool,
  llmConfig: () => LlmConfig
): void {
  app.post("/api/projects/propose-from-po", async (req, reply) => {
    const parsed = ProposeFromPoInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          type: "validation",
          message: fromError(parsed.error).toString(),
        },
      });
    }

    const doc = await pool.query(
      "SELECT id, doc_kind, needs_ocr, extracted_text FROM documents WHERE id = $1",
      [parsed.data.documentId]
    );
    const docRow = DocumentRefSchema.safeParse(doc.rows[0]);
    if (!docRow.success) {
      return reply.status(404).send({
        error: {
          type: "not_found",
          message: `document ${String(parsed.data.documentId)} not found`,
        },
      });
    }
    if (docRow.data.doc_kind !== "po") {
      return reply.status(400).send({
        error: {
          type: "validation",
          message: `document ${String(parsed.data.documentId)} is not marked as a PO (doc_kind=${docRow.data.doc_kind}) — re-upload with docKind=po`,
        },
      });
    }
    if (docRow.data.needs_ocr || docRow.data.extracted_text === null) {
      return reply.status(400).send({
        error: {
          type: "validation",
          message:
            "document has no text layer (scanned) — OCR/vision support is not wired yet",
        },
      });
    }

    const extraction = await completeStructured(llmConfig(), {
      system: SYSTEM_PROMPT,
      user: poExtractionPrompt(docRow.data.extracted_text),
      schema: PoExtractionSchema,
      schemaName: "po_extraction",
    });
    if (extraction.isErr()) {
      const status = extraction.error.type === "not_configured" ? 503 : 502;
      return reply.status(status).send({
        error: {
          type:
            extraction.error.type === "not_configured"
              ? "validation"
              : "storage",
          message: extraction.error.message,
        },
      });
    }

    const result = await proposeProjectFromPo(
      pool,
      parsed.data,
      extraction.value
    );
    if (result.isErr()) {
      const { statusCode, payload } = errorBody(result.error);
      return reply.status(statusCode).send(payload);
    }
    return reply.status(201).send({ actions: result.value });
  });

  app.post("/api/projects/amend-from-ma", async (req, reply) => {
    const parsed = ProposeMaInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          type: "validation",
          message: fromError(parsed.error).toString(),
        },
      });
    }

    const resolved = await resolveProjectForMa(pool, parsed.data.documentId);
    if (resolved.isErr()) {
      const { statusCode, payload } = errorBody(resolved.error);
      return reply.status(statusCode).send(payload);
    }

    const extraction = await completeStructured(llmConfig(), {
      system: MA_SYSTEM_PROMPT,
      user: maExtractionPrompt(resolved.value.documentText),
      schema: MaExtractionSchema,
      schemaName: "ma_extraction",
    });
    if (extraction.isErr()) {
      const status = extraction.error.type === "not_configured" ? 503 : 502;
      return reply.status(status).send({
        error: {
          type:
            extraction.error.type === "not_configured"
              ? "validation"
              : "storage",
          message: extraction.error.message,
        },
      });
    }

    const result = await proposeMaAmendment(
      pool,
      parsed.data,
      resolved.value.projectId,
      extraction.value
    );
    if (result.isErr()) {
      const { statusCode, payload } = errorBody(result.error);
      return reply.status(statusCode).send(payload);
    }
    return reply.status(201).send({ actions: result.value });
  });
}
