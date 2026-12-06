# Change report — read-time content-type sniffing for unlabeled sandbox-written files

**Task:** "PO Reader never got to see the pages of your PO… Files saved from the sandbox arrived labelled 'unknown file type'… where the fault is: in UDAY itself." — diagnose and fix the files-tools content-type wall that stopped the PO/MA tender pipeline.
**Date:** 2026-12-06 · **Branch:** `ws-4/files-contenttype-sniff` · **Fixed point:** `981b2b54` (origin/main, = #534 tip) → `ad476ed4` (1 commit)
**PR:** #536 · **Issue:** #535
**Files (11, +1,339 / −40):**

| File | Δ | Kind |
|---|---|---|
| `front/lib/api/actions/servers/files/tools/content_sniff.ts` | +270 new | sniff helpers + pure resolvers |
| `front/lib/api/actions/servers/files/tools/content_sniff.test.ts` | +293 new | DB-free suite (20 tests) |
| `front/lib/api/actions/servers/files/tools/cat.test.ts` | +204 new | DB-backed integration suite (6 tests) |
| `front/lib/api/actions/servers/files/tools/cat.ts` | +47/−5 | wire sniff into the vision/text gates |
| `front/lib/api/actions/servers/files/tools/extract_text.ts` | +33/−13 | wire sniff into the eligibility gate |
| `front/lib/api/actions/servers/files/tools/extract_text.test.ts` | +97 new (7 tests) | 3 new-behavior + 4 regression pins, real-predicate mock |
| `front/lib/api/actions/servers/files/tools/utils.ts` | +4/−22 | `isReadableAsText` moved out, re-exported |
| `front/types/files.ts` | +20 | `isReadableAsText` new home (leaf module) |
| `front/vitest.storage.config.mjs` | +1 | sniff suite added to DB-free config |
| `AGENTS.md` | +51 | work-history entry |
| `change-reports/2026-12-06-files-contenttype-sniff.md` | +319 new | this report |

## What was asked / what was done

**Asked:** the operator relayed a run post-mortem: the PO Reader agent could not look at page images the PO & MA Lead had written into the sandbox; every `files__cat` answered "binary file (unknown)"; the run burned its tool budget and stopped (correctly writing nothing). The report fingered `cat.ts` trusting the saved label. Implicit ask: verify the diagnosis in code and fix the platform so every agent that must look at a sandbox-written file can.

**Done:** verified the full fault chain against origin/main byte-by-byte (Mountpoint stores objects with no Content-Type → `stat` defaults to octet-stream → both label gates refuse), then fixed it read-side: when the label is generic, the tools now inspect the file — magic bytes first (decisive for images/PDF/zip/gzip), filename extension second (refines zip→OOXML, proves text), no-NUL heuristic third — at both gated tools (`files__cat`, `files__extract_text`). Labeled files keep byte-identical behavior.

## Walkthrough

### `front/lib/api/actions/servers/files/tools/content_sniff.ts` (new)

**Hunk 1 — module doc + `hasGenericContentTypeLabel`**

```ts
const GENERIC_CONTENT_TYPES = new Set(["application/octet-stream", ""]);
export function hasGenericContentTypeLabel(contentType: string): boolean {
  // MIME parameters carry no format information either — the gate layer
  // elsewhere (isReadableAsText) strips them the same way.
  return GENERIC_CONTENT_TYPES.has(stripMimeParameters(contentType));
}
```
- **Code:** a set membership test over the two labels that carry no format information, after stripping MIME parameters (a parameterized `application/octet-stream; charset=…` is equally uninformative; unreachable today, belt-and-braces like the empty-string arm).
- **Logic:** the sniff must fire ONLY when the label is uninformative. A file labeled `image/svg+xml` or `application/pdf` keeps its label's consequences even if its bytes say otherwise — label trust is preserved whenever a real label exists.
- **Technical:** the backend (`gcs_file_system_backend.ts:333-338`) maps a missing S3 ContentType header to exactly `application/octet-stream`; the facade (`file_storage/s3.ts:355-369`) maps HeadObject's absent `ContentType` to `undefined`, so the empty-string arm is belt-and-braces for future backends.

**Hunk 2 — `MAGIC_SIGNATURES` + `sniffContentTypeFromHead`**

```ts
const MAGIC_SIGNATURES: MagicSignature[] = [
  { contentType: "image/png", prefix: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { contentType: "image/jpeg", prefix: [0xff, 0xd8, 0xff] },
  { contentType: "image/gif", prefix: [...Buffer.from("GIF8", "ascii")] },
  { contentType: "image/webp", prefix: [...Buffer.from("RIFF", "ascii")],
    extra: (head) => head.subarray(8, 12).toString("ascii") === "WEBP" },
  { contentType: "image/bmp", prefix: [...Buffer.from("BM", "ascii")] },
  { contentType: "application/pdf", prefix: [...Buffer.from("%PDF-", "ascii")] },
  { contentType: "application/zip", prefix: [0x50, 0x4b, 0x03, 0x04] },
  // …PK\x05\x06 / PK\x07\x08 empty+spanned variants, gzip 1f 8b
];
```
- **Code:** ordered signature table; a match requires the full prefix present (`head.length` guard prevents short-buffer false matches) and, for container formats, the `extra` second-field check.
- **Logic:** the image set is exactly the LLM-vision-supported raster set (`FILE_FORMATS` `cat:"image"` minus SVG — SVG is text-ish and has no useful magic anyway). PDF/zip/gzip exist so refusals stay honest and so `resolveExtractionContentType` can pick PDF up. WebP's `RIFF` prefix alone would match WAV/AVI — the `WEBP` field at offset 8 disambiguates (tested).
- **Technical:** BMP's 2-byte "BM" magic is weak (any file starting "BM" matches); accepted deliberately because a false positive only upgrades a refusal into a vision attempt that fails visibly downstream, while false negatives re-create the reported bug. Zip-family cannot distinguish OOXML from bare zip — that refinement is the extension guess's job.

**Hunk 3 — `EXTENSION_CONTENT_TYPES` + `guessContentTypeFromFileName`**

- **Code:** a flat ext→type map (26 entries: the vision rasters, PDF, the text/cat set, the six office types), consulted via lowercased `path.extname`. Entries carry only types a resolver can act on (text-readable for cat, extraction-eligible for extract_text) — no speculative entries.
- **Logic:** magic is decisive but incomplete — text has no magic, and a bare zip could be a docx. The extension is only ever consulted when the label is generic AND the magic sniff found nothing, so it can never override hard evidence.
- **Technical:** `.hidden` files yield `""` from `extname` → null (tested); case-insensitivity via `.toLowerCase()` (tested with `.DOCX`/`.PDF`). The map intentionally carries only types some consumer recognizes (`isReadableAsText` / extraction gates / vision set) — no speculative entries.

**Hunk 4 — `headLooksLikeText`**

```ts
export function headLooksLikeText(head: Buffer | null): boolean {
  if (!head) return false;
  return !head.includes(0);
}
```
- **Code:** file(1)-style NUL-byte heuristic over the 64-byte head.
- **Logic:** the last-resort text fallthrough for unlabeled files with no known extension. A null head (read failure) must NOT look like text — that would turn storage errors into mojibake dumps; an empty head SHOULD (an empty file reads as "`x` is empty", better than "binary").
- **Technical:** binaries whose first 64 bytes lack NUL can still slip through to the text path; bounded by `catText`'s existing `FILE_OFFLOAD_TEXT_SIZE_BYTES` cap, and rendering junk is cheap and visible. Accepted trade-off, recorded in Cons.

**Hunk 5 — `readHeadBytes`**

```ts
const readResult: Result<Readable | null, unknown> = await fs.read(path);
if (readResult.isErr() || readResult.value === null) return null;
const stream = readResult.value;
return new Promise((resolve) => {
  const chunks: Buffer[] = []; let total = 0; let done = false;
  const finish = (head: Buffer | null) => {
    if (done) return;
    done = true; stream.destroy(); resolve(head);
  };
  stream.on("data", (chunk: Buffer) => { chunks.push(chunk); total += chunk.byteLength;
    if (total >= HEAD_SNIFF_BYTES) finish(Buffer.concat(chunks).subarray(0, HEAD_SNIFF_BYTES)); });
  stream.on("end", () => finish(Buffer.concat(chunks)));
  stream.on("error", () => finish(null));
});
```
- **Code:** opens a FULL read stream, accumulates until 64 bytes, then destroys. `done` guards double-settle (data arriving between the last `data` event and `destroy`).
- **Logic:** takes `Pick<UdayFileSystem, "read">` structurally so the DB-free test can pass a fake; every failure mode (Err, Ok(null), stream error) resolves null — callers must treat null as "could not inspect", never EOF.
- **Technical:** destroys rather than draining — an S3 stream destroy aborts the GET without pulling the body (the reported files were ~200KB–1MB pages; draining all four per sniff would be the expensive shape). One extra request per sniffed cat/extract call, only for generically-labeled files — labeled files never reach this path. No range request: a 64-byte Range GET would save ~nothing vs a destroyed GET and adds a 206 contract dependency.

**Hunk 6 — `resolveCatReadAction` / `resolveExtractionContentType` (pure decision functions)**

```ts
export type CatReadAction =
  | { kind: "vision-image"; contentType: string }
  | { kind: "text" }
  | { kind: "binary"; contentType: string };
```
- **Code:** the entire gate decision as pure data-in/data-out, importing only from `@app/types/*` (+ `UdayFileSystem` as a type-only import). `resolveCatReadAction`: magic → vision-or-honest-binary; else ext→text; else NUL→text; else refuse. `resolveExtractionContentType`: magic or ext, each checked against the shared `isExtractionEligibleContentType` type guard (exported so the extract_text gate and this resolver share one eligibility definition — and so gate-passed variables keep narrowing for `TextExtraction.fromStream`); null when nothing extraction-eligible.
- **Logic:** purity is what makes the 19-test DB-free suite possible and keeps the decision drift-visible in one place. The extraction resolver deliberately does NOT return text types — extraction eligibility is the Tika office set + raster OCR (#534), and pretending otherwise would send csv bytes to Tika.
- **Technical:** for cat, magic wins over extension ("binary (application/zip)" for a zip named .docx — tested); for extraction, extension refines zip (zip+.docx → docx type — tested, because the extraction gate accepts docx but not zip).

### `cat.ts` — hunks 1-3

**Hunk 1 — imports** (`content_sniff` before `utils`, alphabetical for biome organize-imports).

**Hunk 2 — the gate**

```diff
-  const { contentType: mimeType, sizeBytes } = statResult.value;
+  const { contentType, sizeBytes } = statResult.value;
   if (isLLMVisionSupportedImageContentType(contentType)) {
-    return catImage(path, { path, mimeType, sizeBytes });
+    return catImage(path, { path, mimeType: contentType, sizeBytes });
   }
-  if (!isReadableAsText(mimeType)) {
-    return new Ok([{ type: "text", text: `\`${path}\` is a binary file (${mimeType}) and cannot be read as text.` }]);
-  }
+  let mimeType = contentType;
+  let readableAsText = isReadableAsText(mimeType);
+  let sniffedBinaryType: string | null = null;
+  if (!readableAsText && hasGenericContentTypeLabel(mimeType)) {
+    const head = await readHeadBytes(udayFs, path);
+    const action = resolveCatReadAction({ head, fileName: path });
+    switch (action.kind) {
+      case "vision-image":
+        return catImage(path, {
+          path,
+          mimeType: action.contentType,
+          sizeBytes,
+        });
+      case "text":
+        readableAsText = true;
+        break;
+      case "binary":
+        sniffedBinaryType = action.contentType;
+        break;
+      default:
+        assertNever(action);
+    }
+  }
+  if (!readableAsText) {
+    const hint = sniffedBinaryType === "application/pdf"
+      ? " Use `files__extract_text` to pull its text." : "";
+    return new Ok([{ type: "text",
+      text: `\`${path}\` is a binary file (${sniffedBinaryType ?? mimeType}) and cannot be read as text.${hint}` }]);
+  }
```
- **Code:** the labeled-image fast path is untouched. The refusal branch gains a sniff arm that can (a) return the vision block with the sniffed type, (b) set `readableAsText` to fall through to the EXISTING read+`catText` path below (zero changes to pagination/truncation), or (c) remember the sniffed binary type for the refusal message. The union branch is an exhaustive `switch` with `assertNever` (GEN6).
- **Logic:** the reported bug is exactly hunk line 3: the vision block only ever fired for labeled images. After the fix, a Mountpoint-written PNG reaches `catImage` via the sniff with `image/png`, and the downstream `run_model` resource→vision-block conversion (keyed on `imageContentType`) treats it identically to an uploaded image — no consumer-side change anywhere.
- **Technical:** `readHeadBytes` runs only when BOTH gates already failed AND the label is generic — the labeled-pdf refusal (test-pinned) skips it, so no extra request on the labeled paths. The PDF hint keys on `sniffedBinaryType`, i.e. it fires ONLY on the sniffed path — labeled refusals stay byte-identical to main (test-pinned both ways: the unlabeled pdf test asserts the hint, the labeled pdf test asserts its absence).

### `extract_text.ts` — hunks 1-3

**Hunk 1 — imports** (as cat.ts).

**Hunk 2 — the gate**

```diff
-  const { contentType } = statResult.value;
+  const { contentType } = statResult.value;
+  let extractionContentType = contentType;
   if (
-    !isTextExtractionSupportedContentType(contentType) &&
-    !isOcrEligibleImageContentType(contentType)
+    !isExtractionEligibleContentType(extractionContentType)
   ) {
+    if (hasGenericContentTypeLabel(extractionContentType)) {
+      const head = await readHeadBytes(udayFs, path);
+      const resolved = resolveExtractionContentType({ head, fileName: path });
+      if (resolved) extractionContentType = resolved;
+    }
+    if (!isExtractionEligibleContentType(extractionContentType)) {
+      const unlabeledSuffix = hasGenericContentTypeLabel(contentType)
+        ? " The file carries no content-type label (likely saved from the sandbox), and its contents could not be identified." : "";
       return new Err(new MCPError(
-        `\`${contentType}\` is not supported for text extraction. …`,
+        `\`${extractionContentType}\` is not supported for text extraction. …${unlabeledSuffix}`,
         { tracked: false }
       ));
+    }
   }
```
- **Code:** nested structure keeps the original fast path (the eligibility gate passes → zero new work) and only sniffs when the FIRST gate already failed on a generic label; a second evaluation of the shared guard decides refusal with the sniffed type substituted. `isExtractionEligibleContentType` is a type guard (`contentType is ExtractionEligibleContentType`) — the composite of the two raw guards — so the original narrowing behavior at the `fromStream` call site is preserved exactly.
- **Logic:** on a sandbox-written PNG, the gates now see `image/png` → #534's OCR path (`enableOcr: true`) proceeds exactly as for an uploaded screenshot. On a sandbox-written PDF, magic `%PDF-` unlocks the Tika document path.
- **Technical:** the refusal message now reports `extractionContentType` (possibly the sniffed type) rather than the raw label, and the suffix explains the no-label situation — an agent reading the error can act on it instead of retrying formats.

**Hunk 3 — the extraction call**

```diff
-    }).fromStream(readResult.value, contentType);
+    }).fromStream(readResult.value, extractionContentType);
```
- **Code:** the sniffed type flows into the extraction client.
- **Logic:** Tika's handler/transform selection is contentType-driven (`contentTypeConfig`); passing the original octet-stream would break the just-unlocked path.
- **Technical:** the stream is re-opened (`udayFs.read`) after the head read consumed only a destroyed 64-byte probe — no double-consumption; the TextExtraction contract (stream + declared type) is unchanged.

### `utils.ts` + `types/files.ts` — the `isReadableAsText` move

```diff
 # utils.ts
-// TODO(20260429 FILE SYSTEM): Find a more exhaustive approach to cover more files.
-export function isReadableAsText(contentType: string): boolean { … }
+// The text gate lives in @app/types/files (with its TODO) so DB-free modules
+// can share it; re-exported here for the tools that import it from this module.
+export { isReadableAsText } from "@app/types/files";
```
- **Code:** the function body moved verbatim (comment included) to `types/files.ts` next to `stripMimeParameters`, which it already used; utils re-exports.
- **Logic:** `content_sniff.ts` must stay importable DB-free (the sniff suite runs under `vitest.storage.config.mjs`, which has no DB env); importing utils.ts transitively pulls `SpaceResource` → `membership_resource` → `storage/config` which throws at import time without `FRONT_DATABASE_URI` (observed live, twice).
- **Technical:** all six `isReadableAsText` importers (both cat twins, both greps, create, edit, edit_frame_text consumers via utils) keep compiling through the re-export — verified by tsgo 0 and the tools-dir suite (85/85 at move time; 86/86 final). The move is behavior-neutral; the TODO travels with it.

### Tests

**`content_sniff.test.ts` (new, DB-free):** 20 tests across 7 describes — every magic signature (incl. RIFF-not-WebP negative, short-buffer negative), extension map (case, directories, dotfiles, unknown), generic-label recognition incl. the parameterized-label case, NUL heuristic (null/empty/NUL), `readHeadBytes` (64-cap + destroy assertion, small file, stream error, Err, Ok(null)), and both resolvers' decision tables (magic-over-extension precedence on both sides, extension-refined zip→docx, null cases). Added to `vitest.storage.config.mjs` include (the #534 precedent). Carries a `vi.mock(importOriginal)` passthrough because the MAIN config's global setup mocks `text_extraction` always-true (see Gotchas).

**`cat.test.ts` (new, DB-backed):** 6 tests pinning both sides of the gate — labeled PNG → vision block (regression, green on main), unlabeled PNG → vision block (the reported bug, red on main), unlabeled csv → numbered text (red on main), unlabeled pdf → honest refusal + extract hint (red on main), NUL garbage → refusal (green both), labeled pdf → refusal without sniffing, pinned hint-FREE (green both; red under the PR's first hint implementation, which leaked the hint onto the labeled path). Mock seam: `fileStorageMock.setFileMetadata` + `setFileContent` with real magic bytes.

**`extract_text.test.ts`:** 3 new tests (unlabeled image OCR, unlabeled pdf extraction, unidentifiable-blob refusal with the new suffix) + a file-local `vi.mock` restoring the REAL eligibility predicates while keeping the globally-mocked `TextExtraction` client.

### `vitest.storage.config.mjs`

One include line. Mechanical; noted for completeness.

## Architecture impact

```mermaid
flowchart LR
  subgraph sandbox["Sandbox (uday-base 0.8.62)"]
    lead["PO & MA Lead\nmatplotlib / PIL"] -->|FUSE write, no ContentType| mp["mount-s3\nMountpoint"]
  end
  mp -->|PUT object, ContentType absent| s3[(S3 private-uploads prefix)]
  reader["PO Reader / MA Reader\nverifiers / doc-collector"] -->|files__cat / files__extract_text| handler["tool handler\ncat.ts / extract_text.ts"]
  handler -->|stat| backend["GCSFileSystemBackend\nstat → HeadObject"]
  backend -->|absent → application/octet-stream| handler
  handler -->|label generic?| sniff["content_sniff.ts\nreadHeadBytes 64B → magic / ext / NUL"]
  sniff -->|image/png| vision["catImage → resource\nimageContentType → vision block"]
  sniff -->|application/pdf| extract["TextExtraction enableOcr"]
```

- **Layers touched:** the internal files MCP server tool handlers only. No DB, no API surface, no env, no schema, no connectors. The standalone `mcp_server/tools/files/cat.ts` twin is deliberately untouched (it never emits image content by design; its refusal message already names the type).
- **Consumers:** every agent conversation (all files__cat / files__extract_text calls), plus the poke-era remote MCP files tools only via the shared `isReadableAsText` re-export (behavior-identical).
- **Deploy order:** single image pair roll (front-api + front-workers); no migration; nothing to stage. Post-roll, existing unlabeled objects (including the four PO page PNGs) are healed at read time — no data backfill needed.
- **Performance:** zero new requests on any labeled path; one 64-byte destroyed GET per sniff on generic-label paths (i.e., sandbox-written files — exactly the files that were previously refused outright).

## Pros and cons

**Pros**
- Heals the entire existing object population retroactively — no backfill job, no re-upload; the stuck tender run can restart as-is.
- Labeled files keep byte-identical behavior (label trust preserved; only generic labels trigger inspection) — the blast radius is the broken class and nothing else.
- The decision logic is pure and DB-free-tested; the resolvers' precedence rules (magic over ext, honest zip, extraction-eligibility-only) are pinned by tests.
- Honest errors: refusals name the sniffed type; extract refusals explain the no-label situation; PDF refusals point at the OCR tool.
- The `isReadableAsText` move fixes a latent coupling (tools-utils importable only with DB env) that the #534-era DB-free configs papered over.

**Cons**
- The 64-byte head read is an extra storage request per sniffed call. For an agent looping over many unlabeled files (the PO Reader's four pages) that's 4 extra destroyed GETs — negligible, but a bulk listing-and-read agent could multiply it.
- `headLooksLikeText` can route NUL-free binary (e.g. some UTF-16 without BOM, or compact binary encodings) into the text path, rendering mojibake up to the byte cap. Bounded and visible; accepted rather than adding a second content heuristic.
- BMP's 2-byte magic can misidentify "BM…" text files as images; consequence is a failed vision call, not silent corruption. Weak magic accepted deliberately for the raster set.
- Write-side remains unfixed: Mountpoint will keep producing unlabeled objects forever, so the sniff stays load-bearing. A write-side story (sandbox save wrapper setting types, or a post-write metadata backfill) is deliberately out of scope.
- The global text_extraction mock gotcha (below) means future gate tests can silently pass against a hollowed predicate unless each file restores real predicates — a recurring trap, now documented in both new test files.

## Risks & follow-ups

- **Not fixed (by design):** the write side. Mountpoint keeps emitting label-less objects; new agent flows will keep landing in the sniff path. Follow-up option: a sandbox-side save convention or an S3 CopyObject metadata backfill for the conversation prefix.
- **`mcp_server/tools/files/cat.ts` twin:** same label-trust gate, but it never returns image content over MCP (refuses with a type notice), so the reported bug can't occur there; left untouched. If that surface later gains vision, it should reuse `resolveCatReadAction`.
- **`list` still shows octet-stream for sandbox-written files** (list-side enrichment reads the same absent ContentType). Agents may see "unknown" in listings before cat succeeds — acceptable; cat's result is authoritative.
- **Global mock hazard:** `vite.setup.ts` mocks `@app/types/shared/text_extraction` with always-true eligibility. Any future test of extraction gating MUST restore real predicates per-file (pattern shipped in this PR). Recorded as a gotcha for AGENTS.md.
- **Verification not run:** the live prod reproduction (cat a real PO page PNG after the roll) — blocked on merge + build-aws + deploy; the PR carries the runbook (front-api/front-workers roll, then restart the PO/MA run).

## Verification

Commands run (author: worktree `/home/dust/dust-filesniff`, front/; reviewer round: same suite set):

| Gate | Command | Result |
|---|---|---|
| DB-free sniff suite | `npx vitest --config vitest.storage.config.mjs --run` | **46 passed \| 13 skipped** (incl. 20 sniff tests) |
| Red-first (handlers reverted to main) | same DB-backed command, implementation stashed | **6 failed \| 7 passed** — exactly the 6 new-behavior tests red |
| Green after fix | `npx vitest --run lib/api/actions/servers/files/tools/` | **10 files, 86/86 passed** |
| Typecheck | `npx tsgo --noEmit` | exit **0**, 0 errors (clean-install worktree; after sparkle dist built — first run raced the build → 100s of `@uday-tt/sparkle` not-found) |
| Lint/format | `npx biome check <changed files>` | clean after `--write` fixed formatting-only hunks |
| Predicate ground truth | `npx tsx -e 'isTextExtractionSupportedContentType("application/octet-stream")'` | `false` (real module) vs `true` under the global test mock — the mock-hazard proof |

Red-first sequence detail: implementation moved aside + handlers `git checkout --` → only tests present → red run; then `git apply` of the saved patch + files restored → green run. The red run initially appeared to show extract tests passing on main — investigation proved the global always-true mock was hollowing the gate (the debug instrumentation printed `supported=true` under test vs `false` under tsx); the tests were corrected to restore real predicates and the red run re-taken honestly.

Reviewer-round red-firsts: the labeled-pdf hint-absence pin failed against the PR's first implementation (hint leaked onto the labeled path — gap 1), and the parameterized-generic-label test failed against the raw set-membership gate (gap 3); both green after their fixes.

## pr-review round (2026-12-06, same day)

Nine-gap ledger posted on the PR (8 fix, 1 question); 8 fixed on the branch:

1. **(Spec)** "Labeled files byte-identical" was false — the PDF extract hint leaked onto the LABELED pdf refusal path. Fixed: hint keys on `sniffedBinaryType` (the sniff arm's outcome); labeled pdf refusal pinned hint-free, unlabeled pinned hint-present.
2. **(Spec)** Evidence numbers wrong: sniff suite was 19 tests (claimed 21) and three numstat rows had copied `--stat` totals. Fixed in-repo (AGENTS.md + this report); the review's added test makes the final count 20.
3. **(Spec/robustness)** `hasGenericContentTypeLabel` tested the raw label — a parameterized `application/octet-stream; charset=…` (unreachable today) would bypass the sniff. Fixed: `stripMimeParameters` + test.
4. **(Standards GEN6)** `cat.ts` branched on the `CatReadAction` union with if/else. Fixed: exhaustive `switch` + `assertNever`.
5. **(Standards GEN4)** `as { imageContentType?: unknown }` downcast in `cat.test.ts`. Fixed: `in`-narrowing guard.
6. **(Standards, Duplicated Code)** the extraction-eligibility composite existed 3×. Fixed: shared `isExtractionEligibleContentType` — kept as a TYPE GUARD so the `fromStream` narrowing survives (a bare boolean refactor breaks tsgo; found live).
7. **(Standards, orphaned comment)** the moved TODO was duplicated in `utils.ts` above the re-export. Fixed: pruned; TODO lives once with the function.
8. **(Standards, Speculative Generality)** `.gz`/`.svg` extension entries could never influence a decision (no consumer accepts those types). Fixed: dropped; "no speculative entries" now true.
9. **(Spec, scope — QUESTION, open)** `files__grep`, `files__edit`, and the standalone twins still hard-refuse unlabeled sandbox files (same label-gate class); heal in this PR or ticket a follow-up — awaiting the operator/product call.

## Gotchas discovered (for AGENTS.md)

1. `vite.setup.ts` globally mocks the whole `@app/types/shared/text_extraction` module — `isTextExtractionSupportedContentType` is `vi.fn().mockReturnValue(true)`. Every DB-backed test therefore bypasses the extraction eligibility gate unless the file restores real predicates via `vi.mock(..., importOriginal)`.
2. Fresh worktree `tsgo` fails en masse with `@uday-tt/sparkle` not-found until `npm run build -w sparkle` completes; chain it, don't race it.
3. `git stash push -- <paths>` does not stash untracked files; the stash-aside red-first pattern with a saved patch + explicit moves is the reliable shape.
4. `path.extname(".hidden")` returns `""` (dotfiles are not extensions) — the extension map relies on this and tests pin it.

## Continued — 2026-12-06: live ground truth, PR #537, deploy + live verification

**Live ground truth (pre-deploy, the decisive wrinkle):** located the REAL failed run's files in prod — `w/HUSJWOfOVI/pods/vlt_W10jrd6biO/files/runs/RUN-20261206-0811-PO/pages/` (workspace HUSJWOfOVI, project space "PO and Amendments", 4 pages + 2 jpg retries, all unlabeled). HeadObject on them returned **`ContentType: binary/octet-stream`** — NOT the `application/octet-stream` this report's earlier sections assumed. S3 STORES its own default when the writer (Mountpoint) supplies no type: the header is present, not absent, so the backend's fallback never applies and #536's generic set (`application/octet-stream`/empty) **missed the exact label the reported failure runs on**. The user-visible "unknown file type" rendering is this value. PR #536 as merged would NOT have healed these files — caught by verifying against reality before deploying, not by tests (the mocks had mirrored the assumed shape).

**PR #537 (squash 1c0a936672):** widen `GENERIC_CONTENT_TYPES` with `binary/octet-stream`; integration tests switched to the live label shape (one `application/octet-stream` case kept for the backend-default shape). Red-first against the narrow set: **5 failed | 8 passed**; after: tools dir **86/86**, storage suite **46 passed**, tsgo 0, biome clean, CI green. Stale #536-only build cancelled before rolling so no incomplete fix ships.

**Deploy (operator-authorized "merge and make sure it works"):** build 47618387294 ✓ (uday/front-api `sha256:c4d201c6…` 12:05:58 IST, uday/front-workers `sha256:b0a8ead2…` 12:06:11 IST) → `deploy_gate.sh deploy front-api front-workers` exit 0 (pre-deploy gate 3/3 OK → roll → services-stable → post-deploy front-migrate OK; connectors-migrate correctly skipped) → running task digests == the new pushes (front-api:37 on c4d201c6, front-workers:61 on b0a8ead2) → `/api/healthz` 200 → 0 alarms.

**Live verification (one-off front-api:37 task, real tool path, harness `/home/dust/filesniff-live/files_cat_live.ts` via the sbx-diag run-task pattern):** actor avanish.upadhyay@prossimatech.com (admin), space "PO and Amendments" (project), conversation bGiGTunrhp:
```
[harness] stat pod-vlt_W10jrd6biO/runs/RUN-20261206-0811-PO/pages/pg-1.png -> {"contentType":"binary/octet-stream","sizeBytes":1522177}
CAT_RESULT      type=resource imageContentType=image/png
EXTRACT_RESULT  ok: … pg-1.extracted.txt (4 KB)
```
The exact object that answered "binary file (binary/octet-stream) and cannot be read as text" pre-deploy now emits the **vision block** (`image/png`), and `files__extract_text` OCR'd the scan into a 4 KB `.extracted.txt` sibling (the tool's standard artifact — left in place, it is useful to the flow). `HARNESS_EXIT=0`; the one-off task stopped naturally (no residue).

**New gotchas (live-deploy round):** this host's awscli rejects camelCase `--launchType`/`--startedBy` on `ecs run-task` (use `--launch-type`; `--startedBy` dropped) and falls back to EC2 launch type without it ("No Container Instances were found in your cluster" on a Fargate-only cluster). Pod-file scoped paths need the `pod-<spaceSId>/` prefix (`UdayFileSystem.list` fails with "Path does not belong to any known mount" without it — the mount root is not the FS root). The live repos are `uday/front-api`/`uday/front-workers`; legacy `dust/*` repos still resolve but the task defs pull `uday/*:latest` — verify digest roll on the repo the task def references.

**Still owed (unchanged):** write-side story (Mountpoint keeps emitting unlabeled objects; the sniff is load-bearing); grep/edit + twin-surface heal (pr-review question 9); `list` still renders "unknown" for unlabeled objects (cat/extract are authoritative).
