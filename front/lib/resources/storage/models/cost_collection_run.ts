import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { BaseModel } from "@app/lib/resources/storage/wrappers/base";
import type {
  CostCollectionRunStatusType,
  CostCollectionSourceResultType,
  CostCollectionTriggerType,
} from "@app/types/cost";
import type { CreationOptional } from "sequelize";

/**
 * One row per Cost & Architecture collector execution (spec #505), with the
 * outcome of every source inside it. The dashboard reads the newest row to show
 * when data was last collected and whether each source succeeded — a failed
 * source is recorded here, never silently shown as "$0".
 */
export class CostCollectionRunModel extends BaseModel<CostCollectionRunModel> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  declare startedAt: Date;
  declare finishedAt: CreationOptional<Date | null>;
  declare status: CostCollectionRunStatusType;
  declare trigger: CostCollectionTriggerType;
  declare sources: CostCollectionSourceResultType[];
}

CostCollectionRunModel.init(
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
    startedAt: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    finishedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    status: {
      type: DataTypes.STRING(16),
      allowNull: false,
      defaultValue: "running",
    },
    trigger: {
      type: DataTypes.STRING(16),
      allowNull: false,
    },
    sources: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
  },
  {
    modelName: "cost_collection_runs",
    sequelize: frontSequelize,
    indexes: [
      {
        // The dashboard reads the newest run first.
        fields: ["startedAt"],
        name: "cost_collection_runs_started_at_idx",
      },
    ],
  }
);
