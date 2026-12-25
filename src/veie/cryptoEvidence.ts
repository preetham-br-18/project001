import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  CryptographicEvidenceLeaf,
  Ed25519KeyRecord,
  Ed25519SignatureEnvelope,
  MerkleInclusionProof,
  MerkleProofStep,
  PublicKeyInfo,
  VEIE_SCHEMA_VERSION,
  VEIE_SIGNATURE_VERSION,
} from './types.ts';
import { sha256Hex } from './sourceCapture.ts';

/**
 * Deterministic JSON serialization with recursively sorted object keys
 * so SHA-256 digests and Ed25519 signatures remain canonical across runtimes.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalStringify(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const props = keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`);
  return `{${props.join(',')}}`;
}

export type EvidenceLeafInput = Omit<CryptographicEvidenceLeaf, 'schemaVersion' | 'leafDigest'>;

export function computeEvidenceLeafDigest(leaf: Omit<CryptographicEvidenceLeaf, 'leafDigest'>): string {
  return sha256Hex(
    canonicalStringify({
      schemaVersion: leaf.schemaVersion,
      leafIndex: leaf.leafIndex,
      executionMode: leaf.executionMode,
      commitSha: leaf.commitSha,
      testId: leaf.testId,
      testVersion: leaf.testVersion,
      rubricRequirementId: leaf.rubricRequirementId,
      environmentFingerprint: leaf.environmentFingerprint,
      dependencyFingerprint: leaf.dependencyFingerprint,
      inputSeedDigest: leaf.inputSeedDigest,
      outputDigest: leaf.outputDigest,
      exitStatus: leaf.exitStatus,
      passed: leaf.passed,
      isHiddenTest: leaf.isHiddenTest,
      executedAt: leaf.executedAt,
    })
  );
}

export function buildEvidenceLeaf(input: EvidenceLeafInput): CryptographicEvidenceLeaf {
  const base: Omit<CryptographicEvidenceLeaf, 'leafDigest'> = {
    schemaVersion: VEIE_SCHEMA_VERSION,
    ...input,
  };
  return {
    ...base,
    leafDigest: computeEvidenceLeafDigest(base),
  };
}

export function verifyEvidenceLeafDigest(leaf: CryptographicEvidenceLeaf): boolean {
  if (!leaf || typeof leaf.leafDigest !== 'string') return false;
  return computeEvidenceLeafDigest(leaf) === leaf.leafDigest;
}

// RFC 6962 domain separation prefixes to prevent second-preimage attacks
function hashMerkleLeaf(leafDigestHex: string): Buffer {
  const payload = Buffer.from(leafDigestHex, 'hex');
  return crypto.createHash('sha256').update(Buffer.concat([Buffer.from([0x00]), payload])).digest();
}

function hashMerkleInternal(left: Buffer, right: Buffer): Buffer {
  return crypto
    .createHash('sha256')
    .update(Buffer.concat([Buffer.from([0x01]), left, right]))
    .digest();
}

export interface MerkleTreeBuildResult {
  rootHash: string;
  inclusionProofs: Record<string, MerkleInclusionProof>;
}

/**
 * Builds an RFC-6962 domain-separated binary SHA-256 Merkle tree over ordered evidence leaves
 * and generates per-leaf inclusion proofs.
 */
export function buildMerkleTree(leaves: CryptographicEvidenceLeaf[]): MerkleTreeBuildResult {
  if (leaves.length === 0) {
    const emptyRoot = crypto.createHash('sha256').update(Buffer.from([0x00])).digest('hex');
    return { rootHash: emptyRoot, inclusionProofs: {} };
  }

  let currentLevel: Buffer[] = leaves.map((l) => hashMerkleLeaf(l.leafDigest));
  const levels: Buffer[][] = [currentLevel];

  while (currentLevel.length > 1) {
    const nextLevel: Buffer[] = [];
    for (let i = 0; i < currentLevel.length; i += 2) {
      if (i + 1 < currentLevel.length) {
        nextLevel.push(hashMerkleInternal(currentLevel[i], currentLevel[i + 1]));
      } else {
        // Odd node promoted directly without duplication
        nextLevel.push(currentLevel[i]);
      }
    }
    levels.push(nextLevel);
    currentLevel = nextLevel;
  }

  const rootHash = currentLevel[0].toString('hex');
  const inclusionProofs: Record<string, MerkleInclusionProof> = {};

  leaves.forEach((leaf, leafIdx) => {
    const steps: MerkleProofStep[] = [];
    let idx = leafIdx;
    for (let lvl = 0; lvl < levels.length - 1; lvl += 1) {
      const layer = levels[lvl];
      const isRight = idx % 2 === 1;
      const siblingIdx = isRight ? idx - 1 : idx + 1;
      if (siblingIdx < layer.length) {
        steps.push({
          siblingHash: layer[siblingIdx].toString('hex'),
          position: isRight ? 'left' : 'right',
        });
      }
      idx = Math.floor(idx / 2);
    }

    inclusionProofs[leaf.leafDigest] = {
      leafDigest: leaf.leafDigest,
      leafIndex: leaf.leafIndex,
      rootHash,
      steps,
    };
  });

  return { rootHash, inclusionProofs };
}

export function verifyMerkleInclusionProof(
  leaf: CryptographicEvidenceLeaf,
  proof: MerkleInclusionProof | undefined,
  expectedRootHash: string
): boolean {
  if (!proof || !verifyEvidenceLeafDigest(leaf)) return false;
  if (proof.leafDigest !== leaf.leafDigest || proof.rootHash !== expectedRootHash) {
    return false;
  }

  let acc = hashMerkleLeaf(leaf.leafDigest);
  for (const step of proof.steps) {
    const siblingBuf = Buffer.from(step.siblingHash, 'hex');
    if (siblingBuf.length !== 32) return false;
    acc =
      step.position === 'left'
        ? hashMerkleInternal(siblingBuf, acc)
        : hashMerkleInternal(acc, siblingBuf);
  }

  return acc.toString('hex') === expectedRootHash;
}

function generateEd25519KeyRecord(customKeyId?: string): Ed25519KeyRecord {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const keyId =
    customKeyId?.trim() || `veie-k-${sha256Hex(publicKey).slice(0, 12)}`;
  return {
    keyId,
    algorithm: 'Ed25519',
    signatureVersion: VEIE_SIGNATURE_VERSION,
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
    status: 'active',
    createdAt: new Date().toISOString(),
  };
}

function toPublicKeyInfo(record: Ed25519KeyRecord): PublicKeyInfo {
  return {
    keyId: record.keyId,
    algorithm: record.algorithm,
    signatureVersion: record.signatureVersion,
    publicKeyPem: record.publicKeyPem,
    status: record.status,
    createdAt: record.createdAt,
    rotatedAt: record.rotatedAt,
    revokedAt: record.revokedAt,
  };
}

/**
 * Server-side Ed25519 Keyring supporting signature versioning, key rotation, and revocation.
 * Private keys stay strictly in server memory / server-side env / server-only data store
 * and are NEVER returned by public key accessors.
 */
export class VeieKeyringManager {
  private keys: Ed25519KeyRecord[] = [];
  private storageFilePath: string | null = null;
  private initialized = false;
  private readonly initOptions?: {
    storageFilePath?: string | null;
    initialPrivateKeyPem?: string;
    initialKeyId?: string;
  };

  constructor(options?: { storageFilePath?: string | null; initialPrivateKeyPem?: string; initialKeyId?: string }) {
    this.initOptions = options;
    this.storageFilePath =
      options?.storageFilePath === undefined ? this.resolveDefaultPath() : options.storageFilePath;
  }

  private ensureInitialized(): void {
    if (this.initialized) return;
    this.initialized = true;

    const envPriv = (
      this.initOptions?.initialPrivateKeyPem ??
      process.env.VEIE_SIGNING_PRIVATE_KEY_PEM ??
      ''
    ).trim();
    const envKeyId = (this.initOptions?.initialKeyId ?? process.env.VEIE_SIGNING_KEY_ID ?? '').trim();

    if (this.storageFilePath && fs.existsSync(this.storageFilePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.storageFilePath, 'utf8'));
        if (Array.isArray(parsed?.keys) && parsed.keys.length > 0) {
          this.keys = parsed.keys;
        }
      } catch {
        this.keys = [];
      }
    }

    if (envPriv) {
      const normalizedPem = envPriv.replace(/\\n/g, '\n');
      const pubPem = crypto
        .createPublicKey(normalizedPem)
        .export({ type: 'spki', format: 'pem' })
        .toString();
      const keyId = envKeyId || `veie-k-${sha256Hex(pubPem).slice(0, 12)}`;
      const existing = this.keys.find((k) => k.keyId === keyId);
      if (!existing) {
        this.keys.forEach((k) => {
          if (k.status === 'active') {
            k.status = 'rotated';
            k.rotatedAt = new Date().toISOString();
          }
        });
        this.keys.push({
          keyId,
          algorithm: 'Ed25519',
          signatureVersion: VEIE_SIGNATURE_VERSION,
          publicKeyPem: pubPem,
          privateKeyPem: normalizedPem,
          status: 'active',
          createdAt: new Date().toISOString(),
        });
        this.persist();
      } else if (!existing.privateKeyPem) {
        existing.privateKeyPem = normalizedPem;
      }
    }

    if (this.keys.filter((k) => k.status === 'active').length === 0) {
      this.keys.push(generateEd25519KeyRecord());
      this.persist();
    }
  }

  private resolveDefaultPath(): string | null {
    const dir = process.env.VERCEL
      ? path.join('/tmp', '.virintern-data')
      : path.join(process.cwd(), '.data');
    return path.join(dir, 'veie_keyring.json');
  }

  public getKeyringMode(): 'env-key' | 'ephemeral-tmp' | 'local-file' | 'memory-only' {
    if (process.env.VEIE_SIGNING_PRIVATE_KEY_PEM?.trim()) return 'env-key';
    if (!this.storageFilePath) return 'memory-only';
    if (process.env.VERCEL || this.storageFilePath.startsWith('/tmp/')) return 'ephemeral-tmp';
    return 'local-file';
  }

  public getKeyringWarning(): string | null {
    if (this.getKeyringMode() === 'ephemeral-tmp') {
      return 'VEIE signing key is stored in ephemeral /tmp on Vercel. Set VEIE_SIGNING_PRIVATE_KEY_PEM so issued credentials remain verifiable across cold starts.';
    }
    return null;
  }

  private persist(): void {
    if (!this.storageFilePath) return;
    try {
      const dir = path.dirname(this.storageFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.storageFilePath,
        JSON.stringify({ schemaVersion: VEIE_SCHEMA_VERSION, keys: this.keys }, null, 2),
        { mode: 0o600 }
      );
    } catch {
      // Non-fatal in read-only environments when env var holds key
    }
  }

  public getActiveSigningKey(): Ed25519KeyRecord {
    this.ensureInitialized();
    const active = this.keys.find((k) => k.status === 'active' && Boolean(k.privateKeyPem));
    if (!active) {
      throw new Error('No active Ed25519 private signing key is available in VEIE keyring.');
    }
    return active;
  }

  public getPublicKeys(): PublicKeyInfo[] {
    this.ensureInitialized();
    return this.keys.map(toPublicKeyInfo);
  }

  public getPublicKeyById(keyId: string): PublicKeyInfo | undefined {
    this.ensureInitialized();
    const found = this.keys.find((k) => k.keyId === keyId);
    return found ? toPublicKeyInfo(found) : undefined;
  }

  public rotateKey(): PublicKeyInfo {
    this.ensureInitialized();
    const now = new Date().toISOString();
    for (const k of this.keys) {
      if (k.status === 'active') {
        k.status = 'rotated';
        k.rotatedAt = now;
      }
    }
    const next = generateEd25519KeyRecord();
    this.keys.push(next);
    this.persist();
    return toPublicKeyInfo(next);
  }

  public revokeKey(keyId: string): PublicKeyInfo {
    this.ensureInitialized();
    const target = this.keys.find((k) => k.keyId === keyId);
    if (!target) {
      throw new Error(`Signing key "${keyId}" not found.`);
    }
    target.status = 'revoked';
    target.revokedAt = new Date().toISOString();
    if (this.keys.filter((k) => k.status === 'active').length === 0) {
      this.keys.push(generateEd25519KeyRecord());
    }
    this.persist();
    return toPublicKeyInfo(target);
  }

  public signPayload(payload: unknown): Ed25519SignatureEnvelope {
    this.ensureInitialized();
    const active = this.getActiveSigningKey();
    const canonical = canonicalStringify(payload);
    const payloadDigest = sha256Hex(canonical);
    const signature = crypto.sign(
      null,
      Buffer.from(canonical, 'utf8'),
      active.privateKeyPem!
    );

    return {
      signatureVersion: VEIE_SIGNATURE_VERSION,
      keyId: active.keyId,
      algorithm: 'Ed25519',
      payloadDigest,
      signedAt: new Date().toISOString(),
      signatureBase64Url: signature.toString('base64url'),
    };
  }

  public verifyPayload(
    payload: unknown,
    envelope: Ed25519SignatureEnvelope | undefined
  ): {
    valid: boolean;
    keyTrusted: boolean;
    keyInfo?: PublicKeyInfo;
    reason?: string;
  } {
    if (!envelope || typeof envelope.signatureBase64Url !== 'string') {
      return { valid: false, keyTrusted: false, reason: 'Missing Ed25519 signature envelope.' };
    }
    if (envelope.signatureVersion !== VEIE_SIGNATURE_VERSION || envelope.algorithm !== 'Ed25519') {
      return {
        valid: false,
        keyTrusted: false,
        reason: `Unsupported signature algorithm/version (${envelope.signatureVersion}/${envelope.algorithm}).`,
      };
    }

    const key = this.getPublicKeyById(envelope.keyId);
    if (!key) {
      return { valid: false, keyTrusted: false, reason: `Signing key "${envelope.keyId}" is unknown.` };
    }
    if (key.status === 'revoked') {
      return {
        valid: false,
        keyTrusted: false,
        keyInfo: key,
        reason: `Signing key "${envelope.keyId}" has been revoked.`,
      };
    }

    const canonical = canonicalStringify(payload);
    const actualDigest = sha256Hex(canonical);
    if (actualDigest !== envelope.payloadDigest) {
      return {
        valid: false,
        keyTrusted: true,
        keyInfo: key,
        reason: 'Payload digest mismatch: signed document was altered.',
      };
    }

    try {
      const ok = crypto.verify(
        null,
        Buffer.from(canonical, 'utf8'),
        key.publicKeyPem,
        Buffer.from(envelope.signatureBase64Url, 'base64url')
      );
      return ok
        ? { valid: true, keyTrusted: true, keyInfo: key }
        : {
            valid: false,
            keyTrusted: true,
            keyInfo: key,
            reason: 'Ed25519 cryptographic signature verification failed.',
          };
    } catch {
      return {
        valid: false,
        keyTrusted: true,
        keyInfo: key,
        reason: 'Malformed signature encoding or public key.',
      };
    }
  }
}
