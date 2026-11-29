import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { UserModel } from "@app/lib/resources/storage/models/user";
import { BaseModel } from "@app/lib/resources/storage/wrappers/base";
import type { CostPlatformIdType } from "@app/types/cost";
import type { CreationOptional, ForeignKey } from "sequelize";

/**
 * Operator-entered monthly amounts for paid platforms that expose no billing
 * API (Hostinger, SendGrid, Z.ai, ...), part of the Cost & Architecture ledger
 * (spec #505). One amount per platform per calendar month; `amountMicroUsd` is
 * what the ledger totals, `originalAmount` + `originalCurrency` keep what the
 * provider's invoice actually says for display.
 *
 * Platform-wide data (not scoped to a workspace), hence BaseModel. `userId`
 * records who entered the amount and is SET NULL if that user is deleted.
 */
export class CostManualEntryModel extends BaseModel<CostManualEntryModel> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  declare platform: CostPlatformIdType;
  /** First day of the calendar month the amount applies to, `YYYY-MM-DD`. */
  declare month: string;
  declare amountMicroUsd: number;
  declare originalAmount: CreationOptional<number | null>;
  declare originalCurrency: CreationOptional<string | null>;
  declare note: CreationOptional<string | null>;
  declare userId: CreationOptional<ForeignKey<number> | null>;
}

CostManualEntryModel.init(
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
    platform: {
      type: DataTypes.STRING(32),
      allowNull: false,
    },
    month: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },
    amountMicroUsd: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
    originalAmount: {
      type: DataTypes.DOUBLE,
      allowNull: true,
      defaultValue: null,
    },
    originalCurrency: {
      type: DataTypes.STRING(8),
      allowNull: true,
      defaultValue: null,
    },
    note: {
      type: DataTypes.STRING(512),
      allowNull: true,
      defaultValue: null,
    },
    // `userId` is not listed here: the association below defines it.
  },
  {
    modelName: "cost_manual_entries",
    sequelize: frontSequelize,
    indexes: [
      {
        // One amount per platform per month: saving again replaces it.
        unique: true,
        fields: ["platform", "month"],
        name: "cost_manual_entries_platform_month_idx",
      },
      {
        // Back13: deleting a user must not scan this table.
        fields: ["userId"],
        name: "cost_manual_entries_user_id_idx",
      },
    ],
  }
);

// The amount outlives the person who entered it: deleting a user clears the
// reference instead of the row. The foreign key lives in the association only
// (the `keys` pattern) — declaring it as a column as well makes Sequelize emit
// invalid SQL whenever it alters the table.
UserModel.hasMany(CostManualEntryModel, {
  foreignKey: { allowNull: true },
  onDelete: "SET NULL",
});

CostManualEntryModel.belongsTo(UserModel);
