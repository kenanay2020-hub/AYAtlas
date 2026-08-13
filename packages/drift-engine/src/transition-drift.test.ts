import { describe, expect, it } from 'vitest';
import type { IngestedRepositorySnapshot } from '@ayatlas/repository-ingestor';
import { DriftDetectionEngine } from './DriftEngine.js';

const snapshot = (digest: string): IngestedRepositorySnapshot => ({
  identity: { repository: 'kenanay/AykenOS', commitSha: digest.padEnd(40, '0'), manifestDigest: digest },
  observation: { capturedAt: '2026-08-06T20:00:00Z', sourceMode: 'fixture', isDemoData: true },
  verificationState: 'DEMO',
  ignorePolicyVersion: '1.0.0',
  files: [{ path: 'shared/abi/syscalls.h', contentDigest: digest, sourceObjectId: digest, size: 10 }],
});

describe('semantic ABI transition drift', () => {
  it('flags content changes regardless of filename', () => {
    const report = new DriftDetectionEngine().auditTransition(snapshot('base'), snapshot('changed'));
    expect(report.hasCriticalViolations).toBe(true);
    expect(report.driftItems[0].title).toContain('Content Modified');
  });

  it('accepts an exactly ratified path', () => {
    const report = new DriftDetectionEngine().auditTransition(snapshot('base'), snapshot('changed'), new Set(['shared/abi/syscalls.h']));
    expect(report.hasCriticalViolations).toBe(false);
  });
});
