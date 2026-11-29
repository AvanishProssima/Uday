import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { BaseModel } from "@app/lib/resources/storage/wrappers/base";
import type { CreationOptional } from "sequelize";

/**
 * Cost Explorer facts for the Cost & Architecture dashboard (spec #505), one row
 * per (day, account, service, usage type, record type). Platform-wide, so it
 * extends BaseModel rather than WorkspaceAwareModel.
 *
 * Two Cost Explorer queries feed this table because the API allows at most two
 * group-by dimensions per request:
 * - per account, SERVICE x USAGE_TYPE filtered to the `Usage` record type — the
 *   rows that carry a service and a usage type;
 * - per account, RECORD_TYPE unfiltered — the usage / credit / tax / refund split
 *   (service and usageType are empty strings on these rows).
 *
 * Re-collected days are upserted on the natural key, so late-arriving billing
 * data corrects a day instead of duplicating it. Money is integer micro-USD
 * (credits are negative).
 */
export class CostAwsFactModel extends BaseModel<CostAwsFactModel> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  /** UTC day, `YYYY-MM-DD`. */
  declare day: string;
  /** The 12-digit linked account id. */
  declare linkedAccount: string;
  /** Cost Explorer SERVICE dimension (empty on record-type-only rows). */
  declare service: string;
  /** Cost Explorer USAGE_TYPE dimension (empty on record-type-only rows). */
  declare usageType: string;
  /** Usage | Credit | Tax | Refund | ... as Cost Explorer reports it. */
  declare recordType: string;
  declare amountMicroUsd: number;
  declare usageQuantity: CreationOptional<number | null>;
  declare usageUnit: CreationOptional<string | null>;
  /** Cost Explorer flags unfinalized data (the whole current month). */
  declare estimated: CreationOptional<boolean>;
}

CostAwsFactModel.init(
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
    linkedAccount: {
      type: DataTypes.STRING(12),
      allowNull: false,
    },
    service: {
      type: DataTypes.STRING(191),
      allowNull: false,
      defaultValue: "",
    },
    usageType: {
      type: DataTypes.STRING(191),
      allowNull: false,
      defaultValue: "",
    },
    recordType: {
      type: DataTypes.STRING(32),
      allowNull: false,
    },
    amountMicroUsd: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
    usageQuantity: {
      type: DataTypes.DOUBLE,
      allowNull: true,
      defaultValue: null,
    },
    usageUnit: {
      type: DataTypes.STRING(32),
      allowNull: true,
      defaultValue: null,
    },
    estimated: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
  },
  {
    modelName: "cost_aws_fact",
    sequelize: frontSequelize,
    indexes: [
      {
        // The natural key: re-collecting a day upserts instead of duplicating.
        unique: true,
        fields: ["day", "linkedAccount", "recordType", "service", "usageType"],
        name: "cost_aws_facts_natural_key_idx",
      },
      {
        // Period reads for one account (every dashboard query starts here).
        fields: ["linkedAccount", "day"],
        name: "cost_aws_facts_account_day_idx",
      },
    ],
  }
);
