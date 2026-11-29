import { frontSequelize } from "@app/lib/resources/storage";
import { CostAwsFactModel } from "@app/lib/resources/storage/models/cost_aws_fact";
import { CostCollectionRunModel } from "@app/lib/resources/storage/models/cost_collection_run";
import { CostManualEntryModel } from "@app/lib/resources/storage/models/cost_manual_entry";
import { CostSnapshotModel } from "@app/lib/resources/storage/models/cost_snapshot";
import { withTransaction } from "@app/lib/utils/sql_utils";
import type {
  CostCollectionRunStatusType,
  CostCollectionSourceResultType,
  CostCollectionTriggerType,
  CostPlatformIdType,
  CostSnapshotKindType,
} from "@app/types/cost";
import { Op, QueryTypes } from "sequelize";

/**
 * Data access for the Cost & Architecture dashboard (spec #505).
 *
 * These tables are platform-wide (no workspace, no sId) and are written in bulk
 * by the collector, so this is a plain data-access class rather than a
 * BaseResource: it is the only place the cost models are used, and everything it
 * returns is a plain row.
 */

// Postgres accepts at most 65535 bind parameters per statement; 500 rows x 10
// columns stays far below it.
const FACT_UPSERT_BATCH_SIZE = 500;

const FACT_CONFLICT_FIELDS = [
  "day",
  "linkedAccount",
  "recordType",
  "service",
  "usageType",
] as const;

export type CostAwsFactRow = {
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  linkedAccount: string;
  /** Empty on the record-type-only rows. */
  service: string;
  /** Empty on the record-type-only rows. */
  usageType: string;
  recordType: string;
  /** Integer micro-USD; negative for credits and refunds. */
  amountMicroUsd: number;
  usageQuantity: number | null;
  usageUnit: string | null;
  estimated: boolean;
};

export type CostSnapshotRow = {
  key: string;
  payload: Record<string, unknown>;
};

export type CostSnapshotWithDayRow = CostSnapshotRow & {
  kind: CostSnapshotKindType;
  /** UTC day the row was collected, `YYYY-MM-DD`. */
  day: string;
};

export type CostCollectionRunRow = {
  id: number;
  startedAt: Date;
  finishedAt: Date | null;
  status: CostCollectionRunStatusType;
  trigger: CostCollectionTriggerType;
  sources: CostCollectionSourceResultType[];
};

export type CostManualEntryRow = {
  platform: CostPlatformIdType;
  /** First day of the calendar month, `YYYY-MM-DD`. */
  month: string;
  amountMicroUsd: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  note: string | null;
  userId: number | null;
  updatedAt: Date;
};

export type CostLlmUsageRow = {
  workspaceId: number;
  /** UTC day the usage was recorded, `YYYY-MM-DD`. */
  day: string;
  providerId: string;
  modelId: string;
  costMicroUsd: number;
  promptTokens: number;
  completionTokens: number;
  runCount: number;
};

type LatestDayRow = { latestDay: string | null };

function toCostAwsFactRow(model: CostAwsFactModel): CostAwsFactRow {
  return {
    day: model.day,
    linkedAccount: model.linkedAccount,
    service: model.service,
    usageType: model.usageType,
    recordType: model.recordType,
    amountMicroUsd: model.amountMicroUsd,
    usageQuantity: model.usageQuantity ?? null,
    usageUnit: model.usageUnit ?? null,
    estimated: model.estimated ?? false,
  };
}

function toCostCollectionRunRow(
  model: CostCollectionRunModel
): CostCollectionRunRow {
  return {
    id: model.id,
    startedAt: model.startedAt,
    finishedAt: model.finishedAt ?? null,
    status: model.status,
    trigger: model.trigger,
    sources: model.sources,
  };
}

function toCostManualEntryRow(model: CostManualEntryModel): CostManualEntryRow {
  return {
    platform: model.platform,
    month: model.month,
    amountMicroUsd: model.amountMicroUsd,
    originalAmount: model.originalAmount ?? null,
    originalCurrency: model.originalCurrency ?? null,
    note: model.note ?? null,
    userId: model.userId ?? null,
    updatedAt: model.updatedAt,
  };
}

export class CostResource {
  /**
   * Insert or correct Cost Explorer facts on their natural key. Re-collecting a
   * day replaces that day's rows instead of duplicating them.
   */
  static async upsertAwsFacts(rows: CostAwsFactRow[]): Promise<number> {
    for (
      let offset = 0;
      offset < rows.length;
      offset += FACT_UPSERT_BATCH_SIZE
    ) {
      await CostAwsFactModel.bulkCreate(
        rows.slice(offset, offset + FACT_UPSERT_BATCH_SIZE),
        {
          updateOnDuplicate: [
            "amountMicroUsd",
            "usageQuantity",
            "usageUnit",
            "estimated",
            "updatedAt",
          ],
          conflictAttributes: [...FACT_CONFLICT_FIELDS],
        }
      );
    }
    return rows.length;
  }

  /** Every fact from `sinceDay` (inclusive) onwards, in natural-key order. */
  static async getAwsFactsSince(sinceDay: string): Promise<CostAwsFactRow[]> {
    const models = await CostAwsFactModel.findAll({
      where: { day: { [Op.gte]: sinceDay } },
      order: [
        ["day", "ASC"],
        ["linkedAccount", "ASC"],
        ["recordType", "ASC"],
        ["service", "ASC"],
        ["usageType", "ASC"],
      ],
    });
    return models.map(toCostAwsFactRow);
  }

  /** The newest day any fact exists for, or null before the first collection. */
  static async getLatestAwsFactDay(): Promise<string | null> {
    // biome-ignore lint/plugin/noRawSql: MAX over a DATEONLY column; cheaper and simpler than a model round-trip.
    const rows = await frontSequelize.query<LatestDayRow>(
      `SELECT MAX("day") AS "latestDay" FROM "cost_aws_facts"`,
      { type: QueryTypes.SELECT }
    );
    return rows[0]?.latestDay ?? null;
  }

  /** Drop facts older than the retention window. */
  static async deleteAwsFactsBefore(day: string): Promise<number> {
    return CostAwsFactModel.destroy({ where: { day: { [Op.lt]: day } } });
  }

  static async startCollectionRun({
    trigger,
  }: {
    trigger: CostCollectionTriggerType;
  }): Promise<number> {
    const model = await CostCollectionRunModel.create({
      startedAt: new Date(),
      status: "running",
      trigger,
      sources: [],
    });
    return model.id;
  }

  static async finishCollectionRun({
    id,
    status,
    sources,
  }: {
    id: number;
    status: CostCollectionRunStatusType;
    sources: CostCollectionSourceResultType[];
  }): Promise<void> {
    await CostCollectionRunModel.update(
      { status, sources, finishedAt: new Date() },
      { where: { id } }
    );
  }

  /** The newest collector run, or null before the first collection. */
  static async getLatestCollectionRun(): Promise<CostCollectionRunRow | null> {
    const model = await CostCollectionRunModel.findOne({
      order: [["startedAt", "DESC"]],
    });
    return model ? toCostCollectionRunRow(model) : null;
  }

  /**
   * Replace the whole state of one snapshot family in a single transaction:
   * the family keeps exactly `rows`, stamped with `day`. A family whose source
   * fails is not replaced, so it keeps its previous rows — and their day, which
   * the dashboard surfaces as "as of".
   */
  static async replaceSnapshots(
    day: string,
    kind: CostSnapshotKindType,
    rows: CostSnapshotRow[]
  ): Promise<void> {
    // withTransaction, not a raw transaction: it joins the ambient transaction
    // when there is one (every test runs inside one).
    await withTransaction(async (transaction) => {
      await CostSnapshotModel.destroy({ where: { kind }, transaction });
      if (rows.length > 0) {
        await CostSnapshotModel.bulkCreate(
          rows.map((row) => ({
            day,
            kind,
            key: row.key,
            payload: row.payload,
          })),
          { transaction, validate: true }
        );
      }
    });
  }

  /**
   * Replace the state of a single snapshot row, whatever day it was written
   * on. For families whose sources are read one by one (each third-party
   * platform): replacing the whole family there would make concurrent sources
   * delete each other's rows.
   */
  static async replaceSnapshotForKey(
    day: string,
    kind: CostSnapshotKindType,
    key: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    await withTransaction(async (transaction) => {
      await CostSnapshotModel.destroy({ where: { kind, key }, transaction });
      await CostSnapshotModel.create(
        { day, kind, key, payload },
        { transaction }
      );
    });
  }

  /** Every current snapshot row, ordered by family and key. */
  static async getSnapshots(): Promise<CostSnapshotWithDayRow[]> {
    const models = await CostSnapshotModel.findAll({
      order: [
        ["kind", "ASC"],
        ["key", "ASC"],
      ],
    });
    return models.map((model) => ({
      day: model.day,
      kind: model.kind,
      key: model.key,
      payload: model.payload,
    }));
  }

  /** Drop snapshots that no family has refreshed within the retention window. */
  static async deleteSnapshotsBefore(day: string): Promise<number> {
    return CostSnapshotModel.destroy({ where: { day: { [Op.lt]: day } } });
  }

  static async upsertManualEntry({
    platform,
    month,
    amountMicroUsd,
    originalAmount,
    originalCurrency,
    note,
    userId,
  }: {
    platform: CostPlatformIdType;
    month: string;
    amountMicroUsd: number;
    originalAmount: number | null;
    originalCurrency: string | null;
    note: string | null;
    userId: number;
  }): Promise<CostManualEntryRow> {
    const [model] = await CostManualEntryModel.upsert(
      {
        platform,
        month,
        amountMicroUsd,
        originalAmount,
        originalCurrency,
        note,
        userId,
      },
      { conflictFields: ["platform", "month"] }
    );
    return toCostManualEntryRow(model);
  }

  static async deleteManualEntry({
    platform,
    month,
  }: {
    platform: CostPlatformIdType;
    month: string;
  }): Promise<boolean> {
    const deletedCount = await CostManualEntryModel.destroy({
      where: { platform, month },
    });
    return deletedCount > 0;
  }

  static async listManualEntries(): Promise<CostManualEntryRow[]> {
    const models = await CostManualEntryModel.findAll({
      order: [
        ["month", "DESC"],
        ["platform", "ASC"],
      ],
    });
    return models.map(toCostManualEntryRow);
  }

  /**
   * LLM spend recorded per run, aggregated per UTC day, workspace, provider and
   * model since `sinceDate`. Read from the existing per-run usage records:
   * nothing new is tracked for the dashboard.
   */
  static async getLlmUsageSince(sinceDate: Date): Promise<CostLlmUsageRow[]> {
    // biome-ignore lint/plugin/noRawSql: cross-workspace aggregate over run_usages; no model-level equivalent.
    return frontSequelize.query<CostLlmUsageRow>(
      `SELECT
         ru."workspaceId" AS "workspaceId",
         TO_CHAR(DATE_TRUNC('day', ru."createdAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS "day",
         ru."providerId" AS "providerId",
         ru."modelId" AS "modelId",
         -- SUM of a BIGINT comes back NUMERIC, which the driver hands over as
         -- a string: cast so every total is an integer number.
         SUM(ru."costMicroUsd")::BIGINT AS "costMicroUsd",
         SUM(ru."promptTokens")::BIGINT AS "promptTokens",
         SUM(ru."completionTokens")::BIGINT AS "completionTokens",
         COUNT(*)::BIGINT AS "runCount"
       FROM "run_usages" ru
       WHERE ru."createdAt" >= :sinceDate
       GROUP BY 1, 2, ru."providerId", ru."modelId"
       ORDER BY ru."workspaceId", 2, ru."providerId", ru."modelId"`,
      { replacements: { sinceDate }, type: QueryTypes.SELECT }
    );
  }
}
