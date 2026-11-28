/*
Statement 0 — the Cost Explorer fact table (`cost_aws_facts`: Sequelize pluralizes model names, so the table name is chosen to be its own plural) (spec #505, ticket #506): one row per
(day, linked account, AWS service, usage type, record type). Two Cost Explorer
queries feed it because the API allows at most two group-by dimensions per
request: per-account SERVICE x USAGE_TYPE rows filtered to the Usage record type,
and per-account RECORD_TYPE rows (service and usageType empty) carrying the
usage / credit / tax / refund split. Re-collecting a day upserts on the natural
key, so late-arriving billing data corrects a day instead of duplicating it.
Money is integer micro-USD; credits are negative.
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."cost_aws_facts"
(
  "createdAt"    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "day"          DATE                     NOT NULL,
  "linkedAccount" CHARACTER VARYING(12)   NOT NULL,
  -- Empty on the record-type-only rows.
  "service"      CHARACTER VARYING(191)   NOT NULL DEFAULT '',
  -- Empty on the record-type-only rows.
  "usageType"    CHARACTER VARYING(191)   NOT NULL DEFAULT '',
  -- Usage | Credit | Tax | Refund | ... as Cost Explorer reports it.
  "recordType"   CHARACTER VARYING(32)    NOT NULL,
  "amountMicroUsd" BIGINT                  NOT NULL,
  "usageQuantity" DOUBLE PRECISION,
  "usageUnit"    CHARACTER VARYING(32),
  -- Cost Explorer flags unfinalized data (the whole current month).
  "estimated"    BOOLEAN                  NOT NULL DEFAULT FALSE,
  "id"           BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 1 — the natural key: a day is upserted, never duplicated.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "cost_aws_facts_natural_key_idx"
  ON "public"."cost_aws_facts" ("day", "linkedAccount", "recordType", "service", "usageType");

/*
Statement 2 — period reads for one account (every dashboard query starts here).
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "cost_aws_facts_account_day_idx"
  ON "public"."cost_aws_facts" ("linkedAccount", "day");

/*
Statement 3 — one row per collector execution with the outcome of every source
inside it. A failed source is recorded here so the dashboard can show it instead
of silently rendering "$0".
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."cost_collection_runs"
(
  "createdAt"  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "startedAt"  TIMESTAMP WITH TIME ZONE NOT NULL,
  "finishedAt" TIMESTAMP WITH TIME ZONE,
  -- running -> success | partial | failed
  "status"     CHARACTER VARYING(16)    NOT NULL DEFAULT 'running',
  -- schedule | manual
  "trigger"    CHARACTER VARYING(16)    NOT NULL,
  "sources"    JSONB                    NOT NULL DEFAULT '[]',
  "id"         BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 4 — the dashboard reads the newest run first.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "cost_collection_runs_started_at_idx"
  ON "public"."cost_collection_runs" ("startedAt");

/*
Statement 5 — latest observed state that is not a money fact: account
descriptions, ECS services, task definitions, CloudWatch alarms, the AWS budget
and third-party platform usage. One row per (day, kind, key); readers take the
newest day per key, so the dashboard renders without calling AWS on page load.
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."cost_snapshots"
(
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "day"       DATE                     NOT NULL,
  -- account | ecs_service | task_definition | alarm | budget | platform
  "kind"      CHARACTER VARYING(32)    NOT NULL,
  "key"       CHARACTER VARYING(191)   NOT NULL,
  "payload"   JSONB                    NOT NULL,
  "id"        BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 6 — re-collecting a day replaces that day's state for a key.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "cost_snapshots_day_kind_key_idx"
  ON "public"."cost_snapshots" ("day", "kind", "key");

/*
Statement 7 — "newest state per key" reads and the retention delete.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "cost_snapshots_kind_key_day_idx"
  ON "public"."cost_snapshots" ("kind", "key", "day");

/*
Statement 8 — operator-entered monthly amounts for paid platforms that expose no
billing API (Hostinger, SendGrid, Z.ai, ...). One amount per platform per
calendar month; userId records who entered it and is SET NULL if that user is
deleted.
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."cost_manual_entries"
(
  "createdAt"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "platform"         CHARACTER VARYING(32)    NOT NULL,
  -- First day of the calendar month the amount applies to.
  "month"            DATE                     NOT NULL,
  "amountMicroUsd"   BIGINT                   NOT NULL,
  "originalAmount"   DOUBLE PRECISION,
  "originalCurrency" CHARACTER VARYING(8),
  "note"             CHARACTER VARYING(512),
  "userId"           BIGINT REFERENCES "public"."users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "id"               BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 9 — one amount per platform per month: saving again replaces it.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "cost_manual_entries_platform_month_idx"
  ON "public"."cost_manual_entries" ("platform", "month");

/*
Statement 10 — BACK13: deleting a user must not scan this table.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "cost_manual_entries_user_id_idx"
  ON "public"."cost_manual_entries" ("userId");
