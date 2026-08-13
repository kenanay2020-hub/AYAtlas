import type { DriftAuditReport } from '@ayatlas/drift-engine';
import type { IngestedRepositorySnapshot } from '@ayatlas/repository-ingestor';

export const HEALTH_WEIGHTS = {
  repositoryCompleteness: 20,
  provenanceFreshness: 20,
  authorityConsistency: 20,
  evidenceIntegrity: 15,
  abiIntegrity: 15,
  driftSeverity: 10,
} as const;

export interface HealthInputs {
  snapshot: IngestedRepositorySnapshot;
  driftReport: DriftAuditReport;
  expectedPaths?: string[];
  staleEvidenceCount?: number;
  acceptedEvidenceCount?: number;
}

export interface HealthScore {
  total: number;
  label: 'VERIFIED' | 'HEALTHY' | 'DEGRADED' | 'CRITICAL';
  dimensions: Record<keyof typeof HEALTH_WEIGHTS, number>;
  hardLimits: string[];
  calculationVersion: '1.0.0';
}

export class ArchitectureHealthEngine {
  calculate(input: HealthInputs): HealthScore {
    const { snapshot, driftReport } = input;
    const expectedPaths = input.expectedPaths || ['docs/roadmap/CURRENT_PHASE', 'shared/abi'];
    const matched = expectedPaths.filter((expected) => snapshot.files.some((file) => file.path === expected || file.path.startsWith(`${expected}/`))).length;
    const completenessRatio = expectedPaths.length ? matched / expectedPaths.length : 1;
    const staleEvidence = input.staleEvidenceCount || 0;
    const acceptedEvidence = input.acceptedEvidenceCount || 0;
    const critical = driftReport.driftItems.filter((item) => item.severity === 'CRITICAL').length;
    const warnings = driftReport.driftItems.filter((item) => item.severity === 'WARNING').length;
    const hasPhase = snapshot.files.some((file) => file.path === 'docs/roadmap/CURRENT_PHASE');
    const hasAbi = snapshot.files.some((file) => file.path.startsWith('shared/abi/'));

    const dimensions: HealthScore['dimensions'] = {
      repositoryCompleteness: Math.round(HEALTH_WEIGHTS.repositoryCompleteness * completenessRatio),
      provenanceFreshness: staleEvidence > 0 ? 0 : snapshot.identity.manifestDigest ? HEALTH_WEIGHTS.provenanceFreshness : 0,
      authorityConsistency: hasPhase ? HEALTH_WEIGHTS.authorityConsistency : 0,
      evidenceIntegrity: acceptedEvidence > 0 ? HEALTH_WEIGHTS.evidenceIntegrity : snapshot.observation.isDemoData ? 3 : 7,
      abiIntegrity: hasAbi && critical === 0 ? HEALTH_WEIGHTS.abiIntegrity : 0,
      driftSeverity: Math.max(0, HEALTH_WEIGHTS.driftSeverity - critical * 10 - warnings * 2),
    };
    const hardLimits: string[] = [];
    let total = Object.values(dimensions).reduce((sum, value) => sum + value, 0);
    if (snapshot.verificationState === 'TRUNCATED') {
      total = Math.min(total, 69);
      hardLimits.push('TRUNCATED_SNAPSHOT_NOT_VERIFIED');
    }
    if (critical > 0) {
      total = Math.min(total, 40);
      hardLimits.push('CRITICAL_ABI_OR_DRIFT_CAP_40');
    }
    if (staleEvidence > 0) {
      total = Math.min(total, 74);
      hardLimits.push('STALE_EVIDENCE_NOT_VERIFIED');
    }
    const label: HealthScore['label'] = total >= 90 && hardLimits.length === 0 ? 'VERIFIED' : total >= 75 ? 'HEALTHY' : total >= 41 ? 'DEGRADED' : 'CRITICAL';
    return { total, label, dimensions, hardLimits, calculationVersion: '1.0.0' };
  }
}
