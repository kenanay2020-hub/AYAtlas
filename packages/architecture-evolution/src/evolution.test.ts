import { describe, expect, it } from 'vitest';
import type { IngestedRepositorySnapshot } from '@ayatlas/repository-ingestor';
import { ArchitectureEvolutionEngine } from './index.js';

const snap = (sha: string, paths: string[]): IngestedRepositorySnapshot => ({
  identity: { repository: 'kenanay/AykenOS', commitSha: sha, manifestDigest: sha },
  observation: { capturedAt: '2026-01-01T00:00:00Z', sourceMode: 'fixture', isDemoData: true },
  verificationState: 'DEMO', ignorePolicyVersion: '1.0.0',
  files: paths.map((path) => ({ path, contentDigest: `${sha}:${path}`, sourceObjectId: sha, size: 1 })),
});

describe('ArchitectureEvolutionEngine', () => {
  it('discovers first appearances and subsystem activity', () => {
    const timeline = new ArchitectureEvolutionEngine().buildTimeline([
      { snapshot: snap('a', ['kernel/main.c']), committedAt: '2026-01-01T00:00:00Z' },
      { snapshot: snap('b', ['kernel/main.c', 'userspace/semantic-cli/main.rs']), committedAt: '2026-01-02T00:00:00Z' },
    ]);
    expect(new ArchitectureEvolutionEngine().findFirstAppearance(timeline, 'semantic-cli')?.commitSha).toBe('b');
    expect(timeline.subsystemActivity.userspace).toBe(1);
  });

  it('classifies ABI evolution as critical without granting authority', () => {
    const timeline = new ArchitectureEvolutionEngine().buildTimeline([
      { snapshot: snap('a', ['shared/abi/syscalls.h']), committedAt: '2026-01-01T00:00:00Z' },
      { snapshot: snap('b', ['shared/abi/syscalls.h']), committedAt: '2026-01-02T00:00:00Z' },
    ]);
    expect(timeline.events[0]).toMatchObject({ type: 'ABI_CHANGED', severity: 'CRITICAL', grantsNewAuthority: false });
  });
});
