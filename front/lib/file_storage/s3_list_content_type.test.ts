import { S3StorageBackend } from "@app/lib/file_storage/s3";
import { EnvironmentConfig } from "@app/types/shared/utils/config";
import { HeadObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Mock ONLY the S3Client (network); the Command classes stay real so the
// assertions cover the backend's actual request shapes (the E1 battery
// pattern: assert the REQUEST, never the API).
vi.mock("@aws-sdk/client-s3", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aws-sdk/client-s3")>();
  class S3Client {
    send = vi.fn();
  }
  return { ...actual, S3Client };
});

// Keys known to the fake HeadObject responder below. "c.txt" is deliberately
// absent — it stands in for an object that vanished between list and head.
const CONTENT_TYPES: Record<string, string> = {
  "w/ws/conversations/conv/files/a.png": "image/png",
  "w/ws/conversations/conv/files/b.pdf": "application/pdf",
};

function makeBackend() {
  const backend = new S3StorageBackend("bucket");
  const send = (
    backend as unknown as { client: { send: ReturnType<typeof vi.fn> } }
  ).client.send;
  send.mockImplementation(async (cmd: unknown) => {
    if (cmd instanceof ListObjectsV2Command) {
      return {
        IsTruncated: false,
        Contents: [
          {
            Key: "w/ws/conversations/conv/files/",
            Size: 0,
            LastModified: new Date(),
          },
          {
            Key: "w/ws/conversations/conv/files/a.png",
            Size: 100,
            LastModified: new Date(),
          },
          {
            Key: "w/ws/conversations/conv/files/b.pdf",
            Size: 200,
            LastModified: new Date(),
          },
          {
            Key: "w/ws/conversations/conv/files/c.txt",
            Size: 50,
            LastModified: new Date(),
          },
        ],
      };
    }
    if (cmd instanceof HeadObjectCommand) {
      const contentType = CONTENT_TYPES[cmd.input.Key ?? ""];
      if (contentType === undefined) {
        // "c.txt" is deliberately absent: the object vanished between list
        // and head — the listing must survive with contentType unset.
        throw Object.assign(new Error("gone"), { name: "NotFound" });
      }
      return { ContentType: contentType, ContentLength: 1 };
    }
    throw new Error(`unexpected command: ${(cmd as { Name?: string }).Name}`);
  });
  return { backend, send };
}

describe("S3StorageBackend list ContentType enrichment (#531)", () => {
  // The backend constructor reads AWS_REGION through EnvironmentConfig.
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(() => {
    savedEnv.AWS_REGION = process.env.AWS_REGION;
    process.env.AWS_REGION = "us-east-1";
    const cache = (
      EnvironmentConfig as unknown as { cache: Record<string, string> }
    ).cache;
    for (const k of Object.keys(cache)) {
      delete cache[k];
    }
  });

  afterAll(() => {
    if (savedEnv.AWS_REGION === undefined) {
      delete process.env.AWS_REGION;
    } else {
      process.env.AWS_REGION = savedEnv.AWS_REGION;
    }
    const cache = (
      EnvironmentConfig as unknown as { cache: Record<string, string> }
    ).cache;
    for (const k of Object.keys(cache)) {
      delete cache[k];
    }
  });

  it("getFiles populates contentType via HeadObject (ListObjectsV2 omits it)", async () => {
    const { backend } = makeBackend();
    const files = await backend.getFiles({
      prefix: "w/ws/conversations/conv/files/",
      maxResults: 100,
    });

    const byName = new Map(files.map((f) => [f.name, f]));
    expect(byName.get("w/ws/conversations/conv/files/a.png")?.contentType).toBe(
      "image/png"
    );
    expect(byName.get("w/ws/conversations/conv/files/b.pdf")?.contentType).toBe(
      "application/pdf"
    );
  });

  it("getAllFilesByPrefix populates contentType the same way", async () => {
    const { backend, send } = makeBackend();
    const { files, pageFetchCount } = await backend.getAllFilesByPrefix({
      prefix: "w/ws/conversations/conv/files/",
    });

    expect(pageFetchCount).toBe(1);
    const byName = new Map(files.map((f) => [f.name, f]));
    expect(byName.get("w/ws/conversations/conv/files/a.png")?.contentType).toBe(
      "image/png"
    );
    expect(byName.get("w/ws/conversations/conv/files/b.pdf")?.contentType).toBe(
      "application/pdf"
    );
    // Folder placeholders are filtered by callers on their trailing slash and
    // never surfaced with a content type — they must not be head-ed.
    const headed = send.mock.calls
      .filter(([cmd]) => cmd instanceof HeadObjectCommand)
      .map(([cmd]) => (cmd as HeadObjectCommand).input.Key);
    expect(headed).not.toContain("w/ws/conversations/conv/files/");
  });

  it("a HeadObject failure degrades to contentType-unset, not a failed listing", async () => {
    const { backend } = makeBackend();
    const files = await backend.getFiles({
      prefix: "w/ws/conversations/conv/files/",
      maxResults: 100,
    });

    const byName = new Map(files.map((f) => [f.name, f]));
    // "c.txt" throws NotFound in the responder: the entry survives with no
    // contentType (the tree layer's octet-stream default applies) while the
    // siblings still get theirs.
    expect(files).toHaveLength(4);
    expect(byName.get("w/ws/conversations/conv/files/c.txt")?.contentType).toBe(
      undefined
    );
  });
});
