import { buildPodStateS3RestoreCommand } from "@app/lib/api/sandbox/db";
import {
  buildLitestreamAwsConfigContent,
  buildLitestreamAwsConfigStageCommand,
  buildLitestreamConfigStageCommand,
  buildLitestreamCredsStageCommand,
  buildLitestreamS3ConfigYaml,
  buildLitestreamStagingDirCommand,
  buildS3ReplicaUrl,
  getPodStatePrefix,
  LITESTREAM_AWS_CONFIG_PATH,
  LITESTREAM_CONFIG_PATH,
  LITESTREAM_CREDS_PATH,
  LITESTREAM_PROFILE_NAME,
  LITESTREAM_STAGING_ROOT,
  mergeReplicaDatabaseNames,
  parseS3ReplicaDatabaseNames,
} from "@app/lib/api/sandbox/pod_state_s3";
import { renderRootCommand } from "@app/lib/api/sandbox/root_command";
import { describe, expect, test } from "vitest";

describe("pod state S3 arm builders (E5)", () => {
  describe("getPodStatePrefix", () => {
    test("strips the trailing slash from getPodStateBasePath", () => {
      expect(getPodStatePrefix({ workspaceId: "w1", podId: "p1" })).toBe(
        "w/w1/pods/p1/state"
      );
    });
  });

  describe("buildS3ReplicaUrl", () => {
    test("appends the {db}.db layout the watcher writes, with the region query (no GetBucketLocation probe)", () => {
      expect(
        buildS3ReplicaUrl({
          bucket: "b",
          statePrefix: "w/w1/pods/p1/state",
          name: "chat",
          region: "ap-southeast-2",
        })
      ).toBe("s3://b/w/w1/pods/p1/state/chat.db?region=ap-southeast-2");
    });
  });

  describe("buildLitestreamAwsConfigContent", () => {
    test("selects the profile via credential_process pointing at the staged creds", () => {
      const content = buildLitestreamAwsConfigContent({
        region: "ap-southeast-2",
      });
      expect(content).toBe(
        `[profile ${LITESTREAM_PROFILE_NAME}]\n` +
          "region = ap-southeast-2\n" +
          `credential_process = /usr/bin/cat ${LITESTREAM_CREDS_PATH}\n`
      );
      // No credential material in the config itself.
      expect(content).not.toContain("AWS_ACCESS_KEY_ID");
      expect(content).not.toContain("SecretAccessKey");
    });
  });

  describe("buildLitestreamS3ConfigYaml", () => {
    test("configures the native s3 replica while preserving the watcher and socket contract", () => {
      const yaml = buildLitestreamS3ConfigYaml({
        bucket: "bucket-1",
        region: "ap-southeast-2",
        statePrefix: "w/w1/pods/p1/state",
      });
      expect(yaml).toContain("type: s3");
      expect(yaml).toContain("bucket: bucket-1");
      expect(yaml).toContain("path: w/w1/pods/p1/state");
      expect(yaml).toContain("region: ap-southeast-2");
      // The daemon contract carried over from the baked config: json logs
      // (fluent-bit), control socket (pre-sleep sync -wait), directory
      // watcher over the databases dir.
      expect(yaml).toContain("type: json");
      expect(yaml).toContain("path: /run/litestream/litestream.sock");
      expect(yaml).toContain("dir: /pod-state/databases");
      expect(yaml).toContain('pattern: "*.db"');
      expect(yaml).toContain("watch: true");
      // No FUSE path anywhere: the replica must not depend on a mount.
      expect(yaml).not.toContain("/pod-state/replica");
    });
  });

  describe("parseS3ReplicaDatabaseNames", () => {
    const prefix = "w/w1/pods/p1/state";

    test("extracts conforming {db}.db directories from replica keys", () => {
      expect(
        parseS3ReplicaDatabaseNames({
          statePrefix: prefix,
          keys: [
            `${prefix}/chat.db/ltx/0000/00000001.ltx`,
            `${prefix}/tasks.db/ltx/0000/00000001.ltx`,
            `${prefix}/chat.db/ltx/0000/00000002.ltx`,
          ],
        })
      ).toEqual(["chat", "tasks"]);
    });

    test("yields a name even for a partial first upload (restorability is the restore attempt's call)", () => {
      expect(
        parseS3ReplicaDatabaseNames({
          statePrefix: prefix,
          keys: [`${prefix}/chat.db/ltx/stray-tmp`],
        })
      ).toEqual(["chat"]);
    });

    test("drops non-conforming, non-prefix, and bare-prefix keys", () => {
      expect(
        parseS3ReplicaDatabaseNames({
          statePrefix: prefix,
          keys: [
            `${prefix}/Invalid-Name.db/ltx/x`,
            `${prefix}/-o.db/ltx/x`,
            `${prefix}/no-db-suffix/ltx/x`,
            `w/w2/pods/p9/state/chat.db/ltx/x`,
            prefix,
            "",
          ],
        })
      ).toEqual([]);
    });
  });

  describe("mergeReplicaDatabaseNames", () => {
    test("returns the sorted union without duplicates", () => {
      expect(mergeReplicaDatabaseNames(["b", "a"], ["a", "c"])).toEqual([
        "a",
        "b",
        "c",
      ]);
      expect(mergeReplicaDatabaseNames([], [])).toEqual([]);
    });
  });

  describe("staging commands", () => {
    test("config stage lands at the fixed /etc path, dust-state-owned 0600, '; '-joined", () => {
      const rendered = renderRootCommand(buildLitestreamConfigStageCommand());
      expect(rendered).toContain(`mktemp /etc/.stage.XXXXXX`);
      expect(rendered).toContain(`mv -f -- "$tmp" ${LITESTREAM_CONFIG_PATH}`);
      expect(rendered).toContain("chown dust-state:dust-state");
      expect(rendered).toContain("chmod 600");
      // The PR #282 separator pin: every shell statement is "; "-joined — a
      // bare-space join turns `trap` into the command of the rest.
      expect(rendered).toContain("umask 077; ");
    });

    test("session stages land under the dust-state staging root", () => {
      const configRendered = renderRootCommand(
        buildLitestreamAwsConfigStageCommand()
      );
      const credsRendered = renderRootCommand(
        buildLitestreamCredsStageCommand()
      );
      for (const rendered of [configRendered, credsRendered]) {
        expect(rendered).toContain(
          `mktemp ${LITESTREAM_STAGING_ROOT}/.stage.XXXXXX`
        );
        expect(rendered).toContain("chown dust-state:dust-state");
        expect(rendered).toContain("chmod 600");
      }
      expect(configRendered).toContain(
        `mv -f -- "$tmp" ${LITESTREAM_AWS_CONFIG_PATH}`
      );
      expect(credsRendered).toContain(
        `mv -f -- "$tmp" ${LITESTREAM_CREDS_PATH}`
      );

      const dirRendered = renderRootCommand(buildLitestreamStagingDirCommand());
      expect(dirRendered).toContain("-o dust-state");
      expect(dirRendered).toContain("-m 700");
    });
  });

  describe("buildPodStateS3RestoreCommand", () => {
    test("rides the staged shared config via PATHS in argv — never credential material", () => {
      const rendered = renderRootCommand(
        buildPodStateS3RestoreCommand({
          bucket: "bucket-1",
          statePrefix: "w/w1/pods/p1/state",
          name: "chat",
          region: "ap-southeast-2",
          tmpPath: "/pod-state/databases/.restore-chat.db",
        })
      );
      expect(rendered).toContain("runuser -u dust-state -- /usr/bin/env");
      // Stripped: /etc/environment's dust CA bundle leaks through runuser's
      // pam_env and the Go SDK cannot inject it (no WithTransporter).
      expect(rendered).toContain("AWS_CA_BUNDLE=");
      expect(rendered).toContain(
        `AWS_CONFIG_FILE=${LITESTREAM_AWS_CONFIG_PATH}`
      );
      expect(rendered).toContain(`AWS_PROFILE=${LITESTREAM_PROFILE_NAME}`);
      // The ? in the URL gets shell-quoted by the arg renderer (runtime-safe).
      expect(rendered).toContain(
        "litestream restore -if-replica-exists -o /pod-state/databases/.restore-chat.db 's3://bucket-1/w/w1/pods/p1/state/chat.db?region=ap-southeast-2'"
      );
      // The secret-hygiene pin: no credential material anywhere in argv.
      expect(rendered).not.toContain("AWS_ACCESS_KEY_ID=");
      expect(rendered).not.toContain("AWS_SECRET_ACCESS_KEY=");
      expect(rendered).not.toContain("AWS_SESSION_TOKEN=");
    });
  });
});
