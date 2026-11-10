/**
 * Backfill the Uday identity onto persisted agent avatar URLs.
 *
 * Global agents are virtual (resolved from code at read time), so their name
 * and avatar rebrand instantly with no data change. However, agent
 * configuration ROWS persist pictureUrl at creation time: user-created agents
 * that were seeded from a global agent template (or created while the product
 * still pointed at the upstream CDN) carry `https://uday.prossimatech.com/static/systemavatar/...`
 * URLs. Those rows keep rendering the old Uday artwork (and depend on the
 * upstream CDN) until rewritten here.
 *
 * The rewrite maps every upstream systemavatar URL to the equivalent local
 * path (`/static/systemavatar/<file>`), which ships with the app's public
 * assets. Idempotent: rows already pointing at local paths match nothing.
 *
 * Run with: npx tsx scripts/backfill_uday_identity.ts [--execute] [--workspaceId <sId>]
 * Without --execute the script only reports what it would change.
 */

import { AgentConfigurationModel } from "@app/lib/models/agent/agent";
import type { Logger } from "@app/logger/logger";
import { makeScript } from "@app/scripts/helpers";
import { runOnAllWorkspaces } from "@app/scripts/workspace_helpers";
import { Op } from "sequelize";

const OLD_PREFIX = "https://uday.prossimatech.com/static/systemavatar/";
const NEW_PREFIX = "/static/systemavatar/";

// The default agent's avatar file was renamed with the rebrand: the local
// Uday asset is uday_avatar_full.png (there is no local uday_avatar_full.png).
const FILE_RENAMES: Record<string, string> = {
  "uday_avatar_full.png": "uday_avatar_full.png",
};

function mapPictureUrl(pictureUrl: string): string | null {
  if (!pictureUrl.startsWith(OLD_PREFIX)) {
    return null;
  }
  const file = pictureUrl.slice(OLD_PREFIX.length);
  const mapped = FILE_RENAMES[file] ?? file;
  return `${NEW_PREFIX}${mapped}`;
}

async function backfillWorkspace(
  workspace: { id: number; sId: string },
  execute: boolean,
  logger: Logger
): Promise<void> {
  const rows = await AgentConfigurationModel.findAll({
    where: {
      workspaceId: workspace.id,
      pictureUrl: { [Op.like]: `${OLD_PREFIX}%` },
    },
  });

  if (rows.length === 0) {
    logger.info(`[${workspace.sId}] nothing to backfill`);
    return;
  }

  const changes = rows.map((row) => ({
    id: row.id,
    from: row.pictureUrl,
    to: mapPictureUrl(row.pictureUrl),
  }));
  for (const c of changes) {
    logger.info(
      `[${workspace.sId}] agent configuration ${c.id}: ${c.from} -> ${c.to}`
    );
  }

  if (!execute) {
    logger.info(`[${workspace.sId}] dry-run: ${rows.length} row(s) skipped`);
    return;
  }

  for (const row of rows) {
    const next = mapPictureUrl(row.pictureUrl);
    if (!next) {
      continue;
    }
    await row.update({ pictureUrl: next });
  }
  logger.info(`[${workspace.sId}] updated ${rows.length} row(s)`);
}

makeScript(
  {
    workspaceId: {
      type: "string",
      describe: "Workspace sId to backfill (omit to run on all workspaces).",
    },
    execute: {
      type: "boolean",
      describe: "Apply the update (default: dry-run).",
      default: false,
    },
  },
  async ({ workspaceId, execute }, logger) => {
    await runOnAllWorkspaces(
      async (workspace) => {
        await backfillWorkspace(workspace, execute, logger);
      },
      { wId: workspaceId }
    );
  }
);
