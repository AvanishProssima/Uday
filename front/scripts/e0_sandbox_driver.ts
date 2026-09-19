#!/usr/bin/env tsx
import { defaultBuildLogger, Template as E2BTemplate, Sandbox } from "e2b";
/**
 * E0 throwaway driver — issue #20 premise gate (Mountpoint survives E2B betaPause).
 *
 * UNTRACKED SCRATCH SCRIPT: never commit. Only exists to drive the throwaway
 * E2B template `dust-sbx-e0-mountpoint_e0` (sandbox_image_build.ts refuses
 * unregistered names, by design — this script bypasses the registry on purpose).
 *
 * Subcommands:
 *   build-template                       build the E2B template from the pushed ECR image
 *   create                               create a sandbox from the template, print sandboxId
 *   kill <sandboxId>                     kill a sandbox
 *   exec-file <sandboxId> <script>       run a local script file as root (stdout/stderr/exit printed)
 *   exec-cmd <sandboxId> <command>       run a one-line command as root
 *   stage-creds <sandboxId> <credsFile>  pipe a local creds file into /usr/local/bin/e0-write-creds
 *                                        via STDIN (creds never touch argv or logs)
 *
 * Env:
 *   E2B_API_KEY (required)            from the operator (.env.aws-prod-d2.local)
 *   E2B_DOMAIN (optional)             unset => E2B default domain
 *   E0_ECR_IMAGE                      build-template only (full ECR image URI)
 *   E0_ECR_ACCESS_KEY_ID              build-template only (throwaway IAM user)
 *   E0_ECR_SECRET_ACCESS_KEY          build-template only (throwaway IAM user)
 */
import * as fs from "fs";

const EXEC_TIMEOUT_MS = 180_000;

const TEMPLATE_ID = "dust-sbx-e0-mountpoint_e0";
const VCPU = 2;
const MEMORY_MB = 2048;
// Explicit generous lifetime so E2B never auto-pauses mid-round (a controlled
// betaPause at OUR chosen moment is the whole experiment).
const SANDBOX_TIMEOUT_MS = 45 * 60 * 1000;

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`missing required env: ${name}`);
    process.exit(1);
  }
  return v;
}

function connectionOpts(): { apiKey: string; domain?: string } {
  return {
    apiKey: requireEnv("E2B_API_KEY"),
    ...(process.env.E2B_DOMAIN ? { domain: process.env.E2B_DOMAIN } : {}),
  };
}

async function buildTemplate(): Promise<void> {
  const image = requireEnv("E0_ECR_IMAGE");
  const accessKeyId = requireEnv("E0_ECR_ACCESS_KEY_ID");
  const secretAccessKey = requireEnv("E0_ECR_SECRET_ACCESS_KEY");

  console.log(`building template ${TEMPLATE_ID} from ${image}`);
  const builder = E2BTemplate().fromAWSRegistry(image, {
    accessKeyId,
    secretAccessKey,
    region: "ap-southeast-2",
  });
  const result = await E2BTemplate.build(builder, TEMPLATE_ID, {
    ...connectionOpts(),
    cpuCount: VCPU,
    memoryMB: MEMORY_MB,
    onBuildLogs: defaultBuildLogger(),
  });
  console.log(`template built: ${result.templateId}`);
}

async function createSandbox(): Promise<void> {
  const sandbox = await Sandbox.create(TEMPLATE_ID, {
    ...connectionOpts(),
    timeoutMs: SANDBOX_TIMEOUT_MS,
  });
  console.log(sandbox.sandboxId);
}

async function killSandbox(sandboxId: string): Promise<void> {
  await Sandbox.kill(sandboxId, connectionOpts());
  console.log(`killed ${sandboxId}`);
}

function printResult(result: {
  exitCode: number;
  stdout: string;
  stderr: string;
}) {
  console.log(`exitCode=${result.exitCode}`);
  if (result.stdout) {
    console.log("--- stdout:");
    console.log(result.stdout);
  }
  if (result.stderr) {
    console.log("--- stderr:");
    console.log(result.stderr);
  }
}

async function execAsRoot(sandboxId: string, command: string): Promise<void> {
  const sandbox = await Sandbox.connect(sandboxId, connectionOpts());
  const result = await sandbox.commands.run(command, {
    user: "root",
    timeoutMs: EXEC_TIMEOUT_MS,
  });
  printResult(result);
  if (result.exitCode !== 0) {
    process.exitCode = 1;
  }
}

async function stageCreds(sandboxId: string, credsFile: string): Promise<void> {
  const creds = fs.readFileSync(credsFile, "utf8");
  const sandbox = await Sandbox.connect(sandboxId, connectionOpts());
  const handle = await sandbox.commands.run("/usr/local/bin/e0-write-creds", {
    user: "root",
    stdin: true,
    background: true,
    timeoutMs: EXEC_TIMEOUT_MS,
  });
  await sandbox.commands.sendStdin(handle.pid, creds);
  await sandbox.commands.closeStdin(handle.pid);
  const result = await handle.wait();
  printResult(result);
  if (result.exitCode !== 0) {
    process.exitCode = 1;
  } else {
    console.log(`staged ${creds.length} bytes of creds via stdin`);
  }
}

async function main(): Promise<void> {
  const cmd = process.argv[2];
  switch (cmd) {
    case "build-template":
      await buildTemplate();
      break;
    case "create":
      await createSandbox();
      break;
    case "kill": {
      const id = process.argv[3];
      if (!id) {
        console.error("usage: e0_sandbox_driver.ts kill <sandboxId>");
        process.exit(1);
      }
      await killSandbox(id);
      break;
    }
    case "exec-file": {
      const [id, file] = process.argv.slice(3);
      if (!id || !file) {
        console.error(
          "usage: e0_sandbox_driver.ts exec-file <sandboxId> <script>"
        );
        process.exit(1);
      }
      await execAsRoot(id, fs.readFileSync(file, "utf8"));
      break;
    }
    case "exec-cmd": {
      const [id, ...rest] = process.argv.slice(3);
      if (!id || rest.length === 0) {
        console.error(
          "usage: e0_sandbox_driver.ts exec-cmd <sandboxId> <command>"
        );
        process.exit(1);
      }
      await execAsRoot(id, rest.join(" "));
      break;
    }
    case "stage-creds": {
      const [id, file] = process.argv.slice(3);
      if (!id || !file) {
        console.error(
          "usage: e0_sandbox_driver.ts stage-creds <sandboxId> <credsFile>"
        );
        process.exit(1);
      }
      await stageCreds(id, file);
      break;
    }
    default:
      console.error(
        "usage: e0_sandbox_driver.ts build-template | create | kill <id> | " +
          "exec-file <id> <script> | exec-cmd <id> <command> | stage-creds <id> <file>"
      );
      process.exit(1);
  }
}

main().catch((err) => {
  console.error("fatal:", err);
  process.exit(1);
});
