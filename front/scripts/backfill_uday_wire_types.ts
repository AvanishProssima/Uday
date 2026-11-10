/**
 * Backfill persisted wire-type strings for the Uday rebrand (Phase 2).
 *
 * The vnd.dust.* / dust-application/* MIME-type strings are written into the
 * `contentType` column of persisted rows (files, content_fragments). The code
 * now emits and expects the uday.* forms, so existing rows keep matching
 * nothing until rewritten here. Idempotent: rewritten rows match nothing on a
 * second run.
 *
 * Run with: npx tsx scripts/backfill_uday_wire_types.ts [--execute]
 * Without --execute the script only reports what it would change.
 */

import { ContentFragmentModel } from "@app/lib/resources/storage/models/content_fragment";
import { FileModel } from "@app/lib/resources/storage/models/files";
import type { ModelStaticWorkspaceAware } from "@app/lib/resources/storage/wrappers/workspace_models";
import { withTransaction } from "@app/lib/utils/sql_utils";
import type { Logger } from "@app/logger/logger";
import { makeScript } from "@app/scripts/helpers";
import { Op } from "sequelize";

// Prefix mappings applied to every contentType value. Each pair is a plain
// string replace (no wildcard), so unrelated "dust" substrings inside
// contentType values are never touched.
const MAPPINGS: Array<[string, string]> = [
  ["application/vnd.dust.", "application/vnd.uday."],
  ["dust-application/", "uday-application/"],
];

function mapContentType(value: string): string {
  let out = value;
  for (const [from, to] of MAPPINGS) {
    out = out.split(from).join(to);
  }
  return out;
}

// Both models expose the same contentType attribute; the shared static type
// keeps the loop below on one typed findAll path. The workspace-aware static
// is what makes the cross-workspace bypass option typecheck.
const MODELS: Array<{
  name: string;
  model: ModelStaticWorkspaceAware<FileModel>;
}> = [
  { name: "files", model: FileModel },
  {
    name: "content_fragments",
    model:
      ContentFragmentModel as unknown as ModelStaticWorkspaceAware<FileModel>,
  },
];

makeScript({}, async ({ execute }, logger: Logger) => {
  for (const { name, model } of MODELS) {
    await withTransaction(async (t) => {
      // WORKSPACE_ISOLATION_BYPASS: one-shot rebrand backfill sweeps all workspaces.
      const rows = await model.findAll({
        where: {
          [Op.or]: [
            { contentType: { [Op.like]: "%application/vnd.dust.%" } },
            { contentType: { [Op.like]: "dust-application/%" } },
          ],
        },
        // biome-ignore lint/plugin/noUnverifiedWorkspaceBypass: WORKSPACE_ISOLATION_BYPASS verified above
        dangerouslyBypassWorkspaceIsolationSecurity: true,
        transaction: t,
      });

      logger.info(
        { table: name, count: rows.length },
        rows.length === 0
          ? "nothing to backfill"
          : execute
            ? "backfilling rows"
            : "rows would be backfilled (dry run)"
      );

      if (!execute) {
        return;
      }

      for (const row of rows) {
        const next = mapContentType(row.contentType);
        if (next === row.contentType) {
          continue;
        }
        (row as InstanceType<typeof FileModel>).contentType =
          next as InstanceType<typeof FileModel>["contentType"];
        await row.save({ transaction: t });
      }
      logger.info({ table: name, updated: rows.length }, "backfill complete");
    });
  }
});
