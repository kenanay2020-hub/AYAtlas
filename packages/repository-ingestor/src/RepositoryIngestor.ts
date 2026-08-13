import type { ReadOnlyRepositorySource, TreeEntry } from '@ayatlas/github-reader';
import { calculateCanonicalDigest, SnapshotIdentity, SnapshotObservation, SnapshotFile, sha256Pure } from '@ayatlas/snapshot-model';
import { IgnorePolicy } from './IgnorePolicy.js';

export type SnapshotVerificationState =
  | 'DEMO'
  | 'INGESTING'
  | 'VERIFIED'
  | 'TRUNCATED'
  | 'PARTIAL'
  | 'UNVERSIONED_LOCAL'
  | 'FAILED';

export interface IngestedRepositorySnapshot {
  identity: SnapshotIdentity;
  observation: SnapshotObservation;
  files: SnapshotFile[];
  verificationState: SnapshotVerificationState;
  ignorePolicyVersion: string;
}

export class RepositoryIngestor {
  private source: ReadOnlyRepositorySource;
  private ignorePolicy: IgnorePolicy;

  constructor(source: ReadOnlyRepositorySource) {
    this.source = source;
    this.ignorePolicy = new IgnorePolicy();
  }

  async ingestSnapshot(
    requestedRef = 'main',
    sourceMode: 'local' | 'github' | 'fixture' = 'fixture',
    capturedAt = '2026-08-06T20:00:00Z'
  ): Promise<IngestedRepositorySnapshot> {
    // 1. Resolve exact ref to locked commit SHA
    const resolvedRef = await this.source.resolveRef(requestedRef);
    const resolvedCommitSha = resolvedRef.resolvedCommitSha || requestedRef;

    // 2. Fetch tree at exact locked commit SHA
    const treeRes = await this.source.getTree(resolvedCommitSha);
    const rawTree = treeRes.entries;

    // 3. Compute the SHA-256 over actual bytes. Git blob IDs are retained only
    // as sourceObjectId because they are SHA-1/SHA-256 Git object identities,
    // not portable content digests.
    const candidates = rawTree.filter((entry) => entry.type === 'file' && !this.ignorePolicy.shouldIgnore(entry.path));
    const filteredFiles: SnapshotFile[] = [];
    const concurrency = 12;
    let unreadableCount = 0;
    for (let offset = 0; offset < candidates.length; offset += concurrency) {
      const batch = candidates.slice(offset, offset + concurrency);
      const files = await Promise.all(batch.map(async (entry): Promise<SnapshotFile | null> => {
        try {
          const fetched = await this.source.getFile(entry.path, resolvedCommitSha);
          return {
            path: entry.path,
            contentDigest: sha256Pure(fetched.content),
            sourceObjectId: entry.sha,
            size: entry.size ?? new TextEncoder().encode(fetched.content).byteLength,
          };
        } catch (_error) {
          unreadableCount += 1;
          return null;
        }
      }));
      filteredFiles.push(...files.filter((file): file is SnapshotFile => file !== null));
    }
    filteredFiles.sort((a, b) => a.path.localeCompare(b.path));

    const manifestPayload = {
      repository: 'kenanay/AykenOS',
      commitSha: resolvedCommitSha,
      ignorePolicyVersion: '1.0.0',
      files: filteredFiles,
    };

    const manifestDigest = calculateCanonicalDigest(manifestPayload);

    let verificationState: SnapshotVerificationState = 'VERIFIED';
    if (this.source.isDemoMode()) {
      verificationState = 'DEMO';
    } else if (treeRes.isTruncated) {
      verificationState = 'TRUNCATED';
    } else if (sourceMode === 'local' && resolvedCommitSha.startsWith('local_unversioned')) {
      verificationState = 'UNVERSIONED_LOCAL';
    } else if (unreadableCount > 0) {
      verificationState = 'PARTIAL';
    }

    return {
      identity: {
        repository: 'kenanay/AykenOS',
        commitSha: resolvedCommitSha,
        manifestDigest,
      },
      observation: {
        capturedAt,
        sourceMode,
        isDemoData: this.source.isDemoMode(),
      },
      files: filteredFiles,
      verificationState,
      ignorePolicyVersion: '1.0.0',
    };
  }
}
