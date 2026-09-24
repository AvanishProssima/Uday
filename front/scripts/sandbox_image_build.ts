import config from "@app/lib/api/config";
import {
  formatSandboxImageId,
  getSandboxImageFromRegistry,
  type SandboxImageId,
} from "@app/lib/api/sandbox/image";
import {
  buildSandboxImage,
  createAWSRegistryFactory,
  createGCPRegistryFactory,
  type DockerRegistryFactory,
  templateExists,
} from "@app/lib/api/sandbox/providers/e2b_template";
import logger from "@app/logger/logger";
import * as fs from "fs";
import * as readline from "readline";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";

interface BuildArgs {
  image: string;
  tag: string;
  skipCache: boolean;
  dockerRegistry: string;
  rebuild: boolean;
  confirm: boolean;
}

async function promptYesNo(question: string): Promise<boolean> {
  // Flush async logger (pino-pretty) before prompting
  await new Promise<void>((resolve) => logger.flush(() => resolve()));

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    let answered = false;

    rl.on("close", () => {
      if (!answered) {
        process.exit(1);
      }
    });

    rl.question(`${question} [y/N] `, (answer) => {
      answered = true;
      rl.close();
      resolve(answer.toLowerCase() === "y");
    });
  });
}

async function buildImage(args: BuildArgs): Promise<void> {
  const {
    image: imageName,
    tag,
    skipCache,
    dockerRegistry,
    rebuild,
    confirm,
  } = args;

  const imageId: SandboxImageId = { imageName, tag };

  logger.info({ imageName, tag }, "Starting sandbox image build");

  const existsResult = await templateExists(imageId);
  if (existsResult.isErr()) {
    logger.error(
      { err: existsResult.error },
      "Failed to check if template exists"
    );
    process.exit(1);
  }

  if (existsResult.value && !rebuild) {
    logger.error(
      { imageId: formatSandboxImageId(imageId) },
      "Template already exists in E2B. Use --rebuild to rebuild."
    );
    process.exit(1);
  }

  if (existsResult.value && rebuild && !confirm) {
    const confirmed = await promptYesNo(
      `Template ${formatSandboxImageId(imageId)} already exists. Rebuild?`
    );
    if (!confirmed) {
      return;
    }
  }

  const sandboxImageResult = getSandboxImageFromRegistry({ name: imageName });
  if (sandboxImageResult.isErr()) {
    logger.error({ imageName }, "Image not found in registry. Cannot proceed.");
    process.exit(1);
  }
  const sandboxImage = sandboxImageResult.value;

  logger.info(
    { imageName, tag },
    `Building E2B template '${formatSandboxImageId(imageId)}' from registry config`
  );

  const usesDockerBase = sandboxImage.baseImage.type === "docker";

  // Registry selection by presence (E4, #24): the AWS ECR path when
  // SBX_AWS_ECR_REGISTRY is set, else the unchanged GCP Artifact Registry
  // path. Never both — the transition keeps the two registries in lockstep
  // by version constants, not by racing factories.
  const awsEcrRegistry = config.getSandboxAwsEcrRegistry();
  const usesAwsEcr = awsEcrRegistry !== undefined;
  // The GCP Artifact Registry path: a docker-base image not on the ECR path.
  const usesGcpPath = usesDockerBase && !usesAwsEcr;

  if (usesGcpPath && !dockerRegistry) {
    logger.error(
      { imageName },
      "Image uses Docker base. Please provide --docker-registry option or set SBX_GCP_ARTIFACT_REGISTRY env var (GCP path), or set SBX_AWS_ECR_REGISTRY for the ECR path"
    );
    process.exit(1);
  }

  const serviceAccountPath = config.getSandboxGcpArtifactServiceAccountPath();
  if (usesGcpPath && !serviceAccountPath) {
    logger.error(
      { imageName },
      "Image uses Docker base. Please set SBX_GCP_ARTIFACT_SERVICE_ACCOUNT env var to the path of your GCP service account JSON file"
    );
    process.exit(1);
  }

  if (usesGcpPath && serviceAccountPath) {
    if (!fs.existsSync(serviceAccountPath)) {
      logger.error({ serviceAccountPath }, "Service account file not found");
      process.exit(1);
    }
    const stat = fs.statSync(serviceAccountPath);
    if (!stat.isFile()) {
      logger.error(
        { serviceAccountPath },
        "SBX_GCP_ARTIFACT_SERVICE_ACCOUNT must point to a file, not a directory"
      );
      process.exit(1);
    }
  }

  logger.info(
    {
      imageName,
      tag,
      usesDockerBase,
      dockerRegistry: usesDockerBase ? dockerRegistry : "N/A",
      awsEcrRegistry: usesDockerBase && usesAwsEcr ? awsEcrRegistry : null,
    },
    "Building sandbox image"
  );

  // Validation and construction share one block per path so the guards'
  // never-returning exits narrow the key getters (GEN4: no casts).
  let dockerRegistryFactory: DockerRegistryFactory | undefined;
  if (usesDockerBase && usesAwsEcr) {
    const awsEcrAccessKeyId = config.getSandboxAwsEcrAccessKeyId();
    const awsEcrSecretAccessKey = config.getSandboxAwsEcrSecretAccessKey();
    if (!awsEcrAccessKeyId || !awsEcrSecretAccessKey) {
      logger.error(
        { imageName },
        "SBX_AWS_ECR_REGISTRY is set but the E2B pull key is incomplete — set both SBX_AWS_ECR_ACCESS_KEY_ID and SBX_AWS_ECR_SECRET_ACCESS_KEY (the E2B template-builder ECR pull user's key; fromAWSRegistry takes no session token)"
      );
      process.exit(1);
    }
    // The ECR repo lives in the deployment's AWS region — the same
    // single-region concept every other AWS consumer reads. Pre-flighted
    // so a missing AWS_REGION exits with guidance instead of the getter's
    // throw.
    const awsRegion = process.env.AWS_REGION;
    if (!awsRegion) {
      logger.error(
        { imageName },
        "SBX_AWS_ECR_REGISTRY is set but AWS_REGION is not — set it to the deployment's region (the ECR repo and every other AWS consumer read it)"
      );
      process.exit(1);
    }
    dockerRegistryFactory = createAWSRegistryFactory(awsEcrRegistry, {
      accessKeyId: awsEcrAccessKeyId,
      secretAccessKey: awsEcrSecretAccessKey,
      region: awsRegion,
    });
  } else if (usesGcpPath && serviceAccountPath) {
    dockerRegistryFactory = createGCPRegistryFactory(
      dockerRegistry,
      serviceAccountPath
    );
  }

  const result = await buildSandboxImage(sandboxImage, imageId, {
    skipCache,
    dockerRegistryFactory,
  });

  if (result.isErr()) {
    process.exit(1);
  }

  logger.info(
    { templateId: result.value, imageName, tag },
    "Sandbox image built successfully"
  );
}

function getDockerRegistry(cliValue: string | undefined): string {
  if (cliValue) {
    return cliValue;
  }
  return config.getSandboxGcpArtifactRegistry() ?? "";
}

yargs(hideBin(process.argv))
  .option("image", {
    type: "string",
    demandOption: true,
    describe: "Image name (e.g., dust-base)",
  })
  .option("tag", {
    type: "string",
    demandOption: true,
    describe: "E2B image tag (e.g., production, staging)",
  })
  .option("skip-cache", {
    type: "boolean",
    default: false,
    describe: "Force rebuild without using cache",
  })
  .option("docker-registry", {
    type: "string",
    describe:
      "Docker registry URL, GCP path only (fallback: SBX_GCP_ARTIFACT_REGISTRY env var; the ECR path is selected by SBX_AWS_ECR_REGISTRY instead)",
  })
  .option("rebuild", {
    type: "boolean",
    default: false,
    describe:
      "Rebuild even if template exists in E2B (prompts for confirmation unless --confirm)",
  })
  .option("confirm", {
    type: "boolean",
    default: false,
    describe: "Skip all interactive prompts",
  })
  .help("h")
  .alias("h", "help")
  .parseAsync()
  .then(async (args) => {
    await buildImage({
      image: args.image,
      tag: args.tag,
      skipCache: args["skip-cache"],
      dockerRegistry: getDockerRegistry(args["docker-registry"]),
      rebuild: args.rebuild,
      confirm: args.confirm,
    });
    process.exit(0);
  })
  .catch((error) => {
    logger.error({ err: error }, "An error occurred");
    process.exit(1);
  });
