import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { BaseModel } from "@app/lib/resources/storage/wrappers/base";
import type { CostSnapshotKindType } from "@app/types/cost";
import type { CreationOptional } from "sequelize";

/**
 * Latest known state of everything the Cost & Architecture collector observes
 * but that is not a money fact (spec #505): account descriptions, ECS services,
 * task definitions, CloudWatch alarms, the AWS budget and third-party platform
 * usage. One row per (day, kind, key); readers take the newest day per key, so
 * the dashboard renders from the database without calling AWS on page load.
 *
 * Payloads are sanitized before they are written: no credentials, and values
 * from third-party APIs are kept only where they are needed for display.
 */
export class CostSnapshotModel extends BaseModel<CostSnapshotModel> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  /** UTC day, `YYYY-MM-DD`. */
  declare day: string;
  declare kind: CostSnapshotKindType;
  /** Unique inside a kind: an account id, ECS service name, alarm name... */
  declare key: string;
  declare payload: Record<string, unknown>;
}

CostSnapshotModel.init(
  {
    createdAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    day: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },
    kind: {
      type: DataTypes.STRING(32),
      allowNull: false,
    },
    key: {
      type: DataTypes.STRING(191),
      allowNull: false,
    },
    payload: {
      type: DataTypes.JSONB,
      allowNull: false,
    },
  },
  {
    modelName: "cost_snapshots",
    sequelize: frontSequelize,
    indexes: [
      {
        // Re-collecting a day replaces that day's state for a key.
        unique: true,
        fields: ["day", "kind", "key"],
        name: "cost_snapshots_day_kind_key_idx",
      },
      {
        // "Newest state per key" reads and retention deletes.
        fields: ["kind", "key", "day"],
        name: "cost_snapshots_kind_key_day_idx",
      },
    ],
  }
);
