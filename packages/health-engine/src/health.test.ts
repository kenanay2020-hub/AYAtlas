import { describe, expect, it } from 'vitest';
import { ArchitectureHealthEngine } from './index.js';
import type { IngestedRepositorySnapshot } from '@ayatlas/repository-ingestor';

const snapshot: IngestedRepositorySnapshot = {
  identity: { repository: 'kenanay/AykenOS', commitSha: 'a', manifestDigest: 'digest' },
  observation: { capturedAt: '2026-01-01T00:00:00Z', sourceMode: 'github', isDemoData: false },
  verificationState: 'VERIFIED', ignorePolicyVersion: '1',
  files: [
    { path: 'docs/roadmap/CURRENT_PHASE', contentDigest: 'a', sourceObjectId: 'a', size: 1 },
    { path: 'shared/abi/syscalls.h', contentDigest: 'b', sourceObjectId: 'b', size: 1 },
  ],
};
const report = (severity?: 'CRITICAL' | 'WARNING') => ({ snapshotHeadSha: 'a', auditTimestamp: '', driftItems: severity ? [{ id: 'x', category: 'CRITICAL_ABI_FREEZE_VIOLATION' as const, severity, title: '', affectedPath: '', description: '', remediationRecommendation: '' }] : [], hasCriticalViolations: severity === 'CRITICAL', totalDriftCount: severity ? 1 : 0 });

describe('formal health scoring', () => {
  it('caps critical drift at 40', () => expect(new ArchitectureHealthEngine().calculate({ snapshot, driftReport: report('CRITICAL') }).total).toBeLessThanOrEqual(40));
  it('prevents truncated snapshots from becoming verified', () => {
    const score = new ArchitectureHealthEngine().calculate({ snapshot: { ...snapshot, verificationState: 'TRUNCATED' }, driftReport: report() });
    expect(score.total).toBeLessThan(70);
    expect(score.label).not.toBe('VERIFIED');
  });
  it('prevents stale evidence from becoming verified', () => expect(new ArchitectureHealthEngine().calculate({ snapshot, driftReport: report(), staleEvidenceCount: 1 }).label).not.toBe('VERIFIED'));
});
