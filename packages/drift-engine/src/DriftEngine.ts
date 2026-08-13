import { IngestedRepositorySnapshot } from '@ayatlas/repository-ingestor';
import { KnowledgeGraph } from '@ayatlas/knowledge-model';
import { AYKENOS_PHASE_CATALOG } from '@ayatlas/authority-resolver';

export type DriftSeverity = 'CRITICAL' | 'WARNING' | 'INFORMATIONAL';

export type DriftCategory =
  | 'CRITICAL_ABI_FREEZE_VIOLATION'
  | 'PHASE_POINTER_CONTRADICTION'
  | 'UNRATIFIED_IMPLEMENTATION_DRIFT'
  | 'UNBOUND_EVIDENCE_CLAIM';

export interface DriftItem {
  id: string;
  category: DriftCategory;
  severity: DriftSeverity;
  title: string;
  affectedPath: string;
  description: string;
  remediationRecommendation: string;
}

export interface DriftAuditReport {
  snapshotHeadSha: string;
  auditTimestamp: string;
  driftItems: DriftItem[];
  hasCriticalViolations: boolean;
  totalDriftCount: number;
}

export class DriftDetectionEngine {
  auditSnapshot(snapshot: IngestedRepositorySnapshot, _graph?: KnowledgeGraph): DriftAuditReport {
    const driftItems: DriftItem[] = [];

    // Audit 1: ABI Freeze Violations
    const abiFiles = snapshot.files.filter((f) => f.path.startsWith('shared/abi'));
    for (const abiFile of abiFiles) {
      if (abiFile.path.endsWith('custom_syscall.h') || abiFile.path.endsWith('draft_abi.h')) {
        driftItems.push({
          id: `drift-abi-${abiFile.path}`,
          category: 'CRITICAL_ABI_FREEZE_VIOLATION',
          severity: 'CRITICAL',
          title: 'Frozen Syscall ABI Boundary Violation',
          affectedPath: abiFile.path,
          description: `Unratified ABI modification detected in ${abiFile.path}. Syscall ABI boundary is FROZEN under AykenOS Constitution.`,
          remediationRecommendation: 'Revert unratified ABI change or submit formal Phase-25 RFC decision document for governance review.',
        });
      }
    }

    // Audit 2: Phase Pointer Contradiction
    const currentPhaseFile = snapshot.files.find((f) => f.path === 'docs/roadmap/CURRENT_PHASE');
    const hasP25DecisionDoc = snapshot.files.some((f) => f.path.includes('phase25-decision'));
    if (currentPhaseFile && !hasP25DecisionDoc && snapshot.files.some((f) => f.path.includes('phase25'))) {
      driftItems.push({
        id: 'drift-phase-pointer',
        category: 'PHASE_POINTER_CONTRADICTION',
        severity: 'CRITICAL',
        title: 'Phase Pointer vs Decision Set Mismatch',
        affectedPath: 'docs/roadmap/CURRENT_PHASE',
        description: 'Phase-25 reference detected in repository tree without canonical Phase-25 decision set.',
        remediationRecommendation: 'Add ratified Phase-25 canonical decision document or update CURRENT_PHASE pointer.',
      });
    }

    // Audit 3: Unratified Implementation Drift
    const aiRuntimeFiles = snapshot.files.filter((f) => f.path.startsWith('userspace/ai-runtime'));
    if (aiRuntimeFiles.length > 0) {
      driftItems.push({
        id: 'drift-ai-runtime-unratified',
        category: 'UNRATIFIED_IMPLEMENTATION_DRIFT',
        severity: 'WARNING',
        title: 'Unratified Ring3 Policy Runtime Addition',
        affectedPath: 'userspace/ai-runtime/',
        description: 'Ring3 AI runtime implementation detected. Invariant enforced: Code existence does NOT grant active execution authority.',
        remediationRecommendation: 'Keep authority status as BOUNDED under Phase-24 until exact-subject ratification.',
      });
    }

    // Audit 4: Unbound Evidence Claim
    const evidenceFiles = snapshot.files.filter((f) => f.path.startsWith('tools/verification'));
    for (const evFile of evidenceFiles) {
      if (evFile.path.endsWith('unbound_claim.json')) {
        driftItems.push({
          id: `drift-evidence-${evFile.path}`,
          category: 'UNBOUND_EVIDENCE_CLAIM',
          severity: 'WARNING',
          title: 'Evidence Claim Lacking Exact-Subject SHA Binding',
          affectedPath: evFile.path,
          description: 'Evidence candidate claim lacks exact commit SHA binding d8018a2c...',
          remediationRecommendation: 'Bind evidence candidate to exact commit SHA before submitting to governance review.',
        });
      }
    }

    const hasCriticalViolations = driftItems.some((d) => d.severity === 'CRITICAL');

    return {
      snapshotHeadSha: snapshot.identity.commitSha,
      auditTimestamp: snapshot.observation.capturedAt,
      driftItems,
      hasCriticalViolations,
      totalDriftCount: driftItems.length,
    };
  }

  auditTransition(
    baseSnapshot: IngestedRepositorySnapshot,
    targetSnapshot: IngestedRepositorySnapshot,
    ratifiedPaths: ReadonlySet<string> = new Set()
  ): DriftAuditReport {
    const report = this.auditSnapshot(targetSnapshot);
    const baseFiles = new Map(baseSnapshot.files.map((file) => [file.path, file]));
    for (const targetFile of targetSnapshot.files) {
      if (!targetFile.path.startsWith('shared/abi/')) continue;
      const baseFile = baseFiles.get(targetFile.path);
      if (baseFile?.contentDigest === targetFile.contentDigest || ratifiedPaths.has(targetFile.path)) continue;
      report.driftItems.push({
        id: `drift-abi-content-${targetFile.path}`,
        category: 'CRITICAL_ABI_FREEZE_VIOLATION',
        severity: 'CRITICAL',
        title: baseFile ? 'Frozen ABI Content Modified' : 'Frozen ABI Surface Expanded',
        affectedPath: targetFile.path,
        description: `The locked ABI digest changed without a ratified decision binding for ${targetFile.path}.`,
        remediationRecommendation: 'Provide a ratified decision bound to this exact path and target commit, or revert the ABI change.',
      });
    }
    for (const baseFile of baseSnapshot.files) {
      if (!baseFile.path.startsWith('shared/abi/') || targetSnapshot.files.some((file) => file.path === baseFile.path) || ratifiedPaths.has(baseFile.path)) continue;
      report.driftItems.push({
        id: `drift-abi-deleted-${baseFile.path}`,
        category: 'CRITICAL_ABI_FREEZE_VIOLATION',
        severity: 'CRITICAL',
        title: 'Frozen ABI File Deleted',
        affectedPath: baseFile.path,
        description: `A locked ABI file was deleted without a ratified decision binding.`,
        remediationRecommendation: 'Restore the ABI file or provide an exact-subject ratified decision.',
      });
    }
    report.totalDriftCount = report.driftItems.length;
    report.hasCriticalViolations = report.driftItems.some((item) => item.severity === 'CRITICAL');
    return report;
  }
}
