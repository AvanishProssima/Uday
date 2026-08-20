import { createPrivateApiMockRequest } from "@app/tests/utils/generic_private_api_tests";
import { fileStorageMock } from "@app/tests/utils/mocks/file_storage";
import { honoApp } from "@front-api/app";
import { describe, expect, it } from "vitest";

async function postFile(workspaceSId: string, body: Record<string, unknown>) {
  return honoApp.request(`/api/w/${workspaceSId}/files`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/w/:wId/files — workspace_branding", () => {
  it("returns 200 for a logo upload", async () => {
    const { workspace } = await createPrivateApiMockRequest({ role: "admin" });

    const res = await postFile(workspace.sId, {
      contentType: "image/png",
      fileName: "logo.png",
      fileSize: 10000,
      useCase: "workspace_branding",
      useCaseMetadata: { asset: "logo" },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.file).toBeDefined();
    expect(body.file.useCase).toBe("workspace_branding");
  });

  it("returns 200 for a favicon upload", async () => {
    const { workspace } = await createPrivateApiMockRequest({ role: "admin" });

    const res = await postFile(workspace.sId, {
      contentType: "image/png",
      fileName: "favicon.png",
      fileSize: 5000,
      useCase: "workspace_branding",
      useCaseMetadata: { asset: "favicon" },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.file).toBeDefined();
  });

  it("returns 200 for an SVG logo upload", async () => {
    const { workspace } = await createPrivateApiMockRequest({ role: "admin" });

    const res = await postFile(workspace.sId, {
      contentType: "image/svg+xml",
      fileName: "logo.svg",
      fileSize: 8000,
      useCase: "workspace_branding",
      useCaseMetadata: { asset: "logo" },
    });

    expect(res.status).toBe(200);
  });

  it("returns 400 when useCaseMetadata is missing", async () => {
    const { workspace } = await createPrivateApiMockRequest({ role: "admin" });

    const res = await postFile(workspace.sId, {
      contentType: "image/png",
      fileName: "logo.png",
      fileSize: 10000,
      useCase: "workspace_branding",
    });

    expect(res.status).toBe(400);
  });

  it("returns 400 for an invalid asset value", async () => {
    const { workspace } = await createPrivateApiMockRequest({ role: "admin" });

    const res = await postFile(workspace.sId, {
      contentType: "image/png",
      fileName: "logo.png",
      fileSize: 10000,
      useCase: "workspace_branding",
      useCaseMetadata: { asset: "banner" },
    });

    expect(res.status).toBe(400);
  });

  it("returns 400 for an unsupported content type", async () => {
    const { workspace } = await createPrivateApiMockRequest({ role: "admin" });

    const res = await postFile(workspace.sId, {
      contentType: "text/plain",
      fileName: "logo.txt",
      fileSize: 100,
      useCase: "workspace_branding",
      useCaseMetadata: { asset: "logo" },
    });

    expect(res.status).toBe(400);
  });
});

// C7 (issue #50) — the avatar publicUrl degraded fallback. The SPA persists
// this URL (user.imageUrl / agent.pictureUrl) and renders it as a plain
// <img src>, so the endpoint must never 500 on missing public-delivery
// config, and the fallback must be a signed URL on the PUBLIC object (not a
// workspace-authenticated private URL).
describe("POST /api/w/:wId/files — avatar publicUrl (C7 fallback)", () => {
  it("degrades to a signed URL on the public object when public delivery is unconfigured", async () => {
    // S3 with S3_PUBLIC_BASE_URL unset: publicUrl() reports the typed null
    // outcome.
    fileStorageMock.setFilePublicUrl(() => null);

    const { workspace } = await createPrivateApiMockRequest({ role: "admin" });

    const res = await postFile(workspace.sId, {
      contentType: "image/png",
      fileName: "avatar.png",
      fileSize: 10000,
      useCase: "avatar",
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.file.useCase).toBe("avatar");
    expect(body.file.publicUrl).toBe("https://signed-url.test");
    // The fallback signs the PUBLIC version of this file, in the public
    // bucket — not the original, and not an /api/w/... private URL.
    expect(fileStorageMock.signedUrlCalls).toHaveLength(1);
    expect(fileStorageMock.signedUrlCalls[0]?.filePath).toMatch(
      /^files\/w\/[^/]+\/[^/]+\/public$/
    );
    expect(body.file.publicUrl).not.toContain("/api/w/");
  });

  it("returns the configured public URL verbatim without signing", async () => {
    fileStorageMock.setFilePublicUrl(
      () => "https://cdn.example.com/files/w/ws/f/public"
    );

    const { workspace } = await createPrivateApiMockRequest({ role: "admin" });

    const res = await postFile(workspace.sId, {
      contentType: "image/png",
      fileName: "avatar.png",
      fileSize: 10000,
      useCase: "avatar",
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.file.publicUrl).toBe(
      "https://cdn.example.com/files/w/ws/f/public"
    );
    // Configured public delivery must not mint signed URLs.
    expect(fileStorageMock.signedUrlCalls).toHaveLength(0);
    // The upload flow keeps its upload URL.
    expect(body.file.uploadUrl).toContain("/api/w/");
  });
});
