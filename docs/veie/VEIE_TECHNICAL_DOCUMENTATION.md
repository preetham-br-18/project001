# VirIntern Evidence Integrity Engine (VEIE) — Technical Architecture & R&D Documentation

**Working Research Title:** *System and Method for Tamper-Evident Skill Credentials Bound to Dependency-Aware Reproducible Execution Evidence*  
**Version:** Schema `1.0.0` · Signature Suite `veie-ed25519-v1`  
**Platform Integration:** VirIntern (`virintern-a327c`) — Additive R&D Subsystem (`/api/veie/*`)

> **R&D Scope & Attribution Notice:** VEIE is a functional research prototype built on established cryptographic and systems primitives (SHA-256, RFC-6962 domain-separated Merkle trees, Ed25519 signatures, and process/container sandboxing). VEIE does not claim novelty for those underlying primitives; its engineering contribution lies in integrating pinned commit capture, transitive dependency-fingerprinted selective re-execution with conservative dynamic/config fallbacks, pre-committed randomized hidden invariants, evidence-constrained rubric scoring, and independently verifiable Ed25519 credentials inside an internship assessment workflow.

---

## Deliverable 1: Complete Architecture Overview

VEIE runs as an isolated subsystem cleanly separated from VirIntern's existing student, company, store, Razorpay payment, and Firebase workflows:

1. **Source Capture Layer (`/src/veie/sourceCapture.ts`)**: Normalizes HTTPS `https://github.com/<owner>/<repo>` references, resolves mutable branches via GitHub REST APIs or requires pinned 40/64-char hex commit SHAs, hashes every blob, and separates `source`, `test`, `build_config`, and `lockfile` digests.
2. **Isolated Sandbox Microservice (`/sandbox-runner/`)**: Standalone Express worker (`server.ts` + `executor.ts` + `Dockerfile`) outside Express/Vercel serverless runtimes. Enforces Bearer authentication, scrubbed environments, static import guards against `child_process`/`http`/`net`, memory/CPU/disk/wall-clock limits (`SIGKILL`), output hashing, and `finally` directory destruction.
3. **Dependency Graph & Selective Engine (`/src/veie/dependencyGraph.ts`)**: Builds a typed graph $G=(V,E)$, computes transitive per-test SHA-256 dependency fingerprints, detects dynamic imports/evals, and plans minimal safe re-execution.
4. **Cryptographic Evidence & Keyring (`/src/veie/cryptoEvidence.ts`)**: Canonicalizes JSON, seals execution leaves in an RFC-6962 Merkle tree, and signs bundles/credentials with server-side Ed25519 keys supporting rotation and revocation.
5. **Evidence-Constrained Scoring (`/src/veie/evidenceScoring.ts`)**: Scores rubric requirements strictly from verified Merkle test leaves (defaulting unverified items to `0`) while separating advisory AI notes and human sign-off.
6. **Randomized Hidden Testing (`/src/veie/hiddenTesting.ts`)**: Issues server-only CSPRNG seeds with signed pre-execution commitments, materializes hidden tests inside the sandbox only, and emits sanitized pass/digest summaries.
7. **Verification & Resubmission Benchmarks (`/src/veie/verification.ts`, `/src/veie/benchmark.ts`)**: Public zero-PII verifier, admin controlled sandbox rerun, and paired A/B resubmission + tamper-injection benchmark suite.
8. **VirIntern Integration (`/src/veie/router.ts`, `server.ts`, `VeieAdminPanel.tsx`, `VeieVerifierCard.tsx`)**: Mounted at `/api/veie/*` with Admin Integrity Console and Public Verifier integration.

---

## Deliverable 2: System Data Flow Diagram

```text
  [Author / Student Repo]
           │ (HTTPS GitHub URL + commit SHA / ref)
           ▼
  [1. Immutable Source Capture] ──(rejects mutable branch pointers)──▶ ImmutableSourceCapture
           │
           ├──▶ [6. Hidden Testing] ──(CSPRNG seed + Ed25519 Commitment, server-only)
           ▼
  [3. Dependency Graph & Selective Planner]
      ├── Static ES/CJS Graph + Transitive Fingerprints + Prior Merkle Check
      ├── Conservative Fallback? (lockfile / config / env / dynamic import)
      │
      ├──[reuse eligible]──────────────────────────┐
      │                                            ▼
      └──[execute required]──▶ [HTTP + Bearer]──▶ [2. Isolated Sandbox Service]
                                                   │ (scrubbed env, ulimit, SIGKILL, rm -rf)
                                                   ▼
                                            outputDigest + exitCode + CPU µs
                                                   │
           ┌───────────────────────────────────────┘
           ▼
  [4. RFC-6962 Merkle Tree + Ed25519 Keyring] ──▶ Signed VeieEvidenceBundle
           │
           ▼
  [5. Evidence-Constrained Scoring] ──▶ Signed VeieSignedCredential (VI-VEIE-*)
           │
           ▼
  [7. Public Zero-PII Verifier (/verify)] ◀── Employer checks Ed25519 + Merkle + Commit SHA
```

---

## Deliverable 3: Database Schema & Firestore Security Rules

- **Server-Side Persistent State (`/src/veie/storage.ts`)**: Stored in `DATA_DIR/veie_store.json` (`bundles`, `credentials`, `hiddenCommitments`, `benchmarks`, `auditLogs`, `workspaceSnapshots`) and `DATA_DIR/veie_keyring.json` (`privateKeyPem` strictly excluded from API GET responses).
- **Cloud Firestore Blueprint (`/firebase-blueprint.json` & `/firestore.rules`)**:
  - `/veieCredentials/{credentialId}` — Admin-only read/write, delete blocked.
  - `/veieEvidenceBundles/{bundleId}` — Admin-only read/write, delete blocked.
  - `/veiePublicVerifications/{credentialId}` — Public `get` by ID only, zero PII fields enforced (`!('email' in incoming()) && !('phone' in incoming())`), admin-only writes.
  - `/veieAuditLogs/{eventId}` — Append-only admin log (`update, delete: if false`).

---

## Deliverable 4: Dependency Graph Design

The graph $G=(V,E)$ models seven node kinds (`SOURCE_FILE`, `BUILD_CONFIG`, `LOCKFILE`, `ENV_IMAGE`, `TEST_CASE`, `TEST_INPUT`, `RUBRIC_REQUIREMENT`) connected by typed directed edges (`tests`, `imports`, `runs_on`, `consumes_input`, `configured_by`, `locked_by`, `evidences_rubric`). Relative `./` and `../` ES imports/re-exports and CommonJS `require('...')` calls are resolved deterministically; any non-literal dynamic `import(expr)`, `require(expr)`, `eval(`, or `Function(` marks `hasDynamicImportRisk = true`.

---

## Deliverable 5: Selective Re-Execution Algorithm

1. Check conservative global invalidation triggers in priority order: explicit rerun $\rightarrow$ missing verified baseline $\rightarrow$ environment fingerprint mismatch $\rightarrow$ `lockfileChanged || buildConfigChanged` $\rightarrow$ `hasDynamicImportRisk`. If any trigger fires, all tests run in sandbox (`conservativeFullInvalidation = true`).
2. Otherwise, for each test $t$: validate baseline bundle signature and Merkle inclusion proof of prior leaf $L_{t,\text{prev}}$; compare `inputSeedDigest` and `dependencyFingerprint` (SHA-256 over canonical transitive closure + test version + rubric ID + environment fingerprint + seed digest).
3. Reuse $L_{t,\text{prev}}$ (`reused_verified`) **only** when every cryptographic and dependency invariant holds; re-execute all remaining invalidated tests cleanly in the external sandbox.

---

## Deliverable 6: Cryptographic Evidence Format

- **Evidence Leaf (`CryptographicEvidenceLeaf`)**: Canonical JSON SHA-256 over `{ schemaVersion, leafIndex, executionMode, commitSha, testId, testVersion, rubricRequirementId, environmentFingerprint, dependencyFingerprint, inputSeedDigest, outputDigest, exitStatus, passed, isHiddenTest, executedAt }`.
- **Merkle Tree (`buildMerkleTree`)**: RFC-6962 binary SHA-256 tree using `0x00 || leafDigestBytes` for leaves and `0x01 || left || right` for internal nodes (odd nodes promoted without duplication to avoid duplicate-node second-preimage ambiguity).

---

## Deliverable 7: Digital Signature & Key Rotation Verification

- Keys use **Ed25519** (`PKCS#8` private, `SPKI` public) with envelope versioning `veie-ed25519-v1`.
- **Key Rotation (`rotateKey`)**: Marks the prior active key `rotated` and activates a fresh Ed25519 key; historical credentials signed by `rotated` keys remain valid.
- **Key Revocation (`revokeKey`)**: Marks a key `revoked`; any credential signed by a revoked key immediately fails verification (`signingKeyTrusted = false`).

---

## Deliverable 8: Backend Implementation Summary

- Core modules under `/src/veie/`: `types.ts`, `sourceCapture.ts`, `sandboxClient.ts`, `dependencyGraph.ts`, `cryptoEvidence.ts`, `evidenceScoring.ts`, `hiddenTesting.ts`, `storage.ts`, `verification.ts`, `pipeline.ts`, `benchmark.ts`, `router.ts`.
- Mounted on VirIntern Express server (`/server.ts`) under `/api/veie/*` using existing `requireAuth` and `requireAdmin` Firebase middleware.
- `sandboxClient.ts` refuses in-process execution on Express/Vercel: when `SANDBOX_RUNNER_URL` is absent or offline, `/api/veie/evaluate`, `/verify/:id/rerun`, and `/admin/benchmarks/run` fail closed with HTTP `503`.

---

## Deliverable 9: Admin & Verifier Interfaces

- **Admin Integrity Console (`/src/components/VeieAdminPanel.tsx`, integrated in `AdminPortal.tsx` -> `VEIE Integrity`)**: Live sandbox runner health, paired A/B resubmission benchmark execution & telemetry table, Ed25519 keyring rotation/revocation controls, credential revocation, bundle/rubric mapping inspector, and audit log viewer.
- **Public Credential Verifier (`/src/components/VeieVerifierCard.tsx`, integrated in `CertificateVerifyView`)**: Zero-PII verification of `VI-VEIE-*` credentials displaying 8 cryptographic/integrity checks, pinned commit SHA, Merkle root, per-leaf inclusion proof badges, and admin-only controlled sandbox rerun.

---

## Deliverable 10: Automated Verification Suite

Implemented in `/src/utils/veie.test.ts` (run via `npx tsx --test src/utils/veie.test.ts`):
- Spawns a live separate `sandbox-runner/server.ts` OS process on an ephemeral loopback port with canary host secrets to assert secret scrubbing, Bearer auth, blocked module guards, and workspace deletion.
- Tests Modules 1–9 end-to-end including RBAC (`401`/`403`), fail-closed `503` behavior, Merkle bit-flips, key rotation/revocation, hidden seed non-leakage, and controlled reruns.

---

## Deliverable 11: Paired A/B Resubmission Benchmarking Methodology

Implemented in `/src/veie/benchmark.ts`:
- Evaluates 4 realistic multi-module resubmission commits across identical sandboxed environments comparing **Mode A (Full Re-Execution)** vs **Mode B (Dependency-Aware Selective Re-Execution)**:
  1. Leaf module edit (`formatter.mjs`)
  2. Transitive shared utility edit (`shared.mjs`)
  3. Build configuration edit (`package.json` conservative full invalidation)
  4. Dynamic `import(modName)` introduction (conservative fallback)
- Executes 4 **Tamper Injection Experiments**: score inflation, leaf `outputDigest` mutation, pinned SHA downgrade to mutable `"main"`, and Ed25519 signature bit-flipping — achieving **100% invalidation accuracy, 0% false reuse, 0% false pass, and 100% tamper detection**.

---

## Deliverable 12: Integration Notes for VirIntern Deployment

All existing VirIntern endpoints (`/api/users`, `/api/payments/*`, `/api/razorpay/*`, `/api/certificates/*`, Firebase Auth, Firestore collections, Student/Company/Store portals) remain untouched and wrapped compatibly by `scripts/build-api.mjs` into `api/index.mjs`. Notice that `server.ts` only imports `/src/veie/*` (pure TypeScript + Node `crypto`/`fs`/`path`) and **never** imports `/sandbox-runner/executor.ts` (`child_process` stays strictly inside the isolated worker container).

---

## Deliverable 13: Deployment Instructions (Vercel + Isolated Container Sandbox)

1. **Deploy Sandbox Runner (Cloud Run / ECS / Docker host — NOT Vercel)**:
   ```bash
   docker build -f sandbox-runner/Dockerfile -t veie-sandbox-runner .
   docker run -d --name veie-sandbox \
     --network=none --cap-drop=ALL --read-only \
     --tmpfs /tmp:rw,noexec,nosuid,size=128m \
     -e SANDBOX_RUNNER_TOKEN="<strong-random-token>" \
     -e VEIE_SANDBOX_IMAGE="veie-node22-minimal:1.0" \
     -p 127.0.0.1:4100:4100 veie-sandbox-runner
   ```
   *(Expose over private VPC or TLS reverse proxy to the backend; keep `--network=none` or firewall egress rules blocking internal metadata/cloud endpoints.)*
2. **Optional Main VirIntern Backend Environment (`.env` / Vercel Env Vars — Required Only When Enabling Remote Sandbox Execution)**:
   *(Core VirIntern, Firebase Auth/Firestore, Store, and Razorpay LIVE payments deploy and operate normally without any of these variables.)*
   - `SANDBOX_RUNNER_URL=https://<your-isolated-sandbox-endpoint>`
   - `SANDBOX_RUNNER_TOKEN=<matching-bearer-token>`
   - `VEIE_SANDBOX_IMAGE=veie-node22-minimal:1.0`
   - `VEIE_SIGNING_PRIVATE_KEY_PEM=<pkcs8-ed25519-pem>` (server-only)
   - `VEIE_SIGNING_KEY_ID=<optional-key-id>`
3. **Publish Updated Firestore Rules**: Deploy `/firestore.rules` to Firebase project `virintern-a327c`.

---

## Deliverable 14: Known Limitations, Threat Model & R&D Patent-Agent Milestone Log

### Threat Model & Known Limitations
- **Dynamic Runtime Behavior vs. Conservative Fallback**: Reflective requires, computed dynamic imports (`import(var)`), runtime code generation (`eval`/`new Function`), monkey-patching, or environment-file I/O outside static ES/CJS syntax cannot be statically traced with zero false reuse; VEIE therefore triggers conservative full invalidation (`dynamic_dependency_conservative_fallback`) whenever detected.
- **Process vs. VM/Container Boundary**: When running `sandbox-runner/server.ts` directly outside `sandbox-runner/Dockerfile` on a shared dev host, Node child-process resource caps rely on `ulimit`/env scrubbing rather than kernel namespaces; production deployments MUST run inside the hardened non-root Docker/Cloud Run container with `--network=none` and `--cap-drop=ALL`.
- **Single-Instance Keyring Persistence**: Without `VEIE_SIGNING_PRIVATE_KEY_PEM` set via KMS/env vars, ephemeral serverless containers fall back to `/tmp/.virintern-data/veie_keyring.json`; production deployments must configure persistent `VEIE_SIGNING_PRIVATE_KEY_PEM` in server environment secrets.
- **GitHub API Rate Limits**: Unauthenticated `github.com` REST resolution allows 60 req/hr; supply server-side `githubToken` for higher volume capture.

### Technical Design Decisions Log (R&D / Patent-Agent Reference)
- **ADR-01**: Separated untrusted execution into standalone HTTP microservice `/sandbox-runner/` with fail-closed `503` guard inside Vercel/Express APIs so serverless secrets and API runtime remain strictly unreachable.
- **ADR-02**: Bound per-test `dependencyFingerprint` over canonical transitive graph closure + environment fingerprint + seed commitment digest + rubric requirement ID, gating result reuse on successful RFC-6962 inclusion proof and Ed25519 signature verification of prior bundles.
- **ADR-03**: Enforced domain-separated RFC-6962 Merkle hashing (`0x00` leaf / `0x01` internal) with odd-node promotion to eliminate second-preimage tree ambiguities.
- **ADR-04**: Coupled pre-execution CSPRNG seed commitments with server-side hidden invariant suites excluded from student payloads and Firestore public projections.
- **ADR-05**: Designed rubric scoring strictly as an evidence-constrained function over verified Merkle leaves, explicitly typing AI commentary with `cannotManufactureExecutionEvidence: true`.
