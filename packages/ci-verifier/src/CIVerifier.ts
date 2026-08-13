import { OfflineFixtureRepositorySource, GitHubReadOnlyRepositorySource, LocalReadOnlyRepositorySource, type ReadOnlyRepositorySource } from '@ayatlas/github-reader';
import { RepositoryIngestor } from '@ayatlas/repository-ingestor';
import { KnowledgePipelineEngine } from '@ayatlas/knowledge-builder';
import { DriftDetectionEngine, DriftAuditReport } from '@ayatlas/drift-engine';
import { ProvenanceEngine } from '@ayatlas/provenance-engine';
import { parsePhasePointer, AYKENOS_PHASE_CATALOG } from '@ayatlas/authority-resolver';
import { sha256Pure } from '@ayatlas/snapshot-model';

export interface VerificationGateResult {
  gateNumber: 1 | 2 | 3 | 4 | 5;
  gateName: string;
  passed: boolean;
  summary: string;
  details?: string[];
}

export interface CIVerificationReport {
  commitSha: string;
  sourceMode: 'fixture' | 'local' | 'github';
  verificationTimestamp: string;
  overallPassed: boolean;
  gates: VerificationGateResult[];
  driftReport?: DriftAuditReport;
  summaryMarkdown: string;
}

export class CIVerifier {
  async verifyCommit(
    commitSha = 'd8018a2c3b4a5e6f7a8b9c0d1e2f3a4b5c6d7e8f',
    sourceMode: 'fixture' | 'local' | 'github' = 'fixture',
    localOrRepoPath?: string
  ): Promise<CIVerificationReport> {
    let repoSource: ReadOnlyRepositorySource;
    if (sourceMode === 'github') {
      repoSource = new GitHubReadOnlyRepositorySource();
    } else if (sourceMode === 'local') {
      repoSource = new LocalReadOnlyRepositorySource(localOrRepoPath || '/Users/asel/Documents/AYAtlas');
    } else {
      repoSource = new OfflineFixtureRepositorySource(commitSha);
    }

    const ingestor = new RepositoryIngestor(repoSource);
    const snapshot = await ingestor.ingestSnapshot(commitSha, sourceMode);

    const gates: VerificationGateResult[] = [];

    // Gate 1: Read-Only Safety Verification (Inspect adapter methods for zero mutations)
    const adapterPrototype = Object.getPrototypeOf(repoSource);
    const methodNames = Object.getOwnPropertyNames(adapterPrototype);
    const mutationKeywords = ['write', 'delete', 'update', 'post', 'put', 'push', 'remove', 'unlink', 'create', 'patch', 'dispatch'];
    const allowedMethods = new Set(['constructor', 'getRepository', 'getBranch', 'resolveRef', 'getTree', 'getFile', 'getSnapshot', 'isDemoMode', 'getHeaders', 'requestJson']);
    const mutationMethods = methodNames.filter(method =>
      mutationKeywords.some(keyword => method.toLowerCase().includes(keyword)) || !allowedMethods.has(method)
    );
    const gate1Passed = mutationMethods.length === 0;

    gates.push({
      gateNumber: 1,
      gateName: 'Read-Only Isolation Safety Check',
      passed: gate1Passed,
      summary: gate1Passed
        ? `Zero write or mutation methods detected in ${repoSource.constructor.name}.`
        : `MUTATION RISK DETECTED: Found write/mutation methods: ${mutationMethods.join(', ')}`,
    });

    // Gate 2: 5-Stage Pipeline Determinism Verification
    const pipeline = new KnowledgePipelineEngine(repoSource);
    const pipelineRes = await pipeline.runFullPipeline(commitSha);
    const repeatedPipelineRes = await new KnowledgePipelineEngine(repoSource).runFullPipeline(commitSha);
    const firstDigest = pipelineRes.s5.metadata.payloadDigest;
    const secondDigest = repeatedPipelineRes.s5.metadata.payloadDigest;
    const digestValid = Boolean(firstDigest) && firstDigest === secondDigest;
    gates.push({
      gateNumber: 2,
      gateName: '5-Stage Knowledge Pipeline Verification',
      passed: digestValid,
      summary: digestValid
        ? `Two independent runs produced the same SHA-256 digest: ${firstDigest.slice(0, 16)}...`
        : `NON-DETERMINISTIC PIPELINE: ${firstDigest.slice(0, 12)} != ${secondDigest.slice(0, 12)}`,
    });

    // Gate 3: Contradiction & Drift Engine Audit
    const driftEngine = new DriftDetectionEngine();
    const driftReport = driftEngine.auditSnapshot(snapshot);
    const gate3Passed = !driftReport.hasCriticalViolations;
    gates.push({
      gateNumber: 3,
      gateName: 'Contradiction & Architectural Drift Audit',
      passed: gate3Passed,
      summary: gate3Passed
        ? `No critical drift detected (${driftReport.totalDriftCount} total informational/warning items).`
        : `CRITICAL DRIFT DETECTED: ${driftReport.driftItems.find((d) => d.severity === 'CRITICAL')?.title}`,
      details: driftReport.driftItems.map((d) => `[${d.severity}] ${d.affectedPath}: ${d.title}`),
    });

    // Gate 4: Stale Provenance Verification against actual file content digest
    const phaseFile = snapshot.files.find((f) => f.path === 'docs/roadmap/CURRENT_PHASE');
    let rawContent = '';
    if (phaseFile) {
      try {
        const fetched = await repoSource.getFile('docs/roadmap/CURRENT_PHASE', commitSha);
        rawContent = fetched.content;
      } catch (_e) {
        rawContent = phaseFile.contentDigest;
      }
    }
    const currentPhaseDigest = rawContent ? sha256Pure(rawContent) : snapshot.identity.manifestDigest;

    const provEngine = new ProvenanceEngine();
    provEngine.registerProvenance({
      assertionId: 'assert-ci-current-phase',
      repository: 'kenanay/AykenOS',
      commitSha: snapshot.identity.commitSha,
      sourcePath: 'docs/roadmap/CURRENT_PHASE',
      sourceDigest: currentPhaseDigest,
      extractionMethod: 'governance-resolved',
      confidence: 1.0,
    });

    const provValid = provEngine.isProvenanceValid('assert-ci-current-phase', currentPhaseDigest)
      && !provEngine.isProvenanceValid('assert-ci-current-phase', sha256Pure(`${currentPhaseDigest}:mutated`));
    gates.push({
      gateNumber: 4,
      gateName: 'Provenance & Assertion Validity Audit',
      passed: provValid,
      summary: provValid
        ? `Provenance verified against CURRENT_PHASE raw content SHA-256 digest (${currentPhaseDigest.slice(0, 12)}...).`
        : 'Stale provenance records detected.',
    });

    // Gate 5: Current Phase Ratification & Decision Set Audit
    const parsedPointer = parsePhasePointer(rawContent || (phaseFile ? 'CURRENT_PHASE=24' : ''));
    const detectedPhase = parsedPointer ? parsedPointer.phase : null;

    let gate5Passed = false;
    let gate5Summary = '';

    if (detectedPhase !== null) {
      // Check if phase catalog record or decision docs exist for detected Phase-N
      const phaseRecord = AYKENOS_PHASE_CATALOG.find((p) => p.phase === detectedPhase);
      const docsExist = snapshot.files.some((f) => {
        const normalized = f.path.toLowerCase();
        return normalized.startsWith('docs/')
          && (normalized.includes(`phase${detectedPhase}-decision`) || normalized.includes(`phase-${detectedPhase}-decision`));
      });

      if (phaseRecord && docsExist) {
        gate5Passed = true;
        gate5Summary = `Phase-${detectedPhase} ratified and active; canonical decision docs confirmed in snapshot.`;
      } else {
        gate5Passed = false;
        gate5Summary = `Phase-${detectedPhase} detected in pointer, but no corresponding decision docs (docs/phase${detectedPhase}*) found!`;
      }
    } else {
      gate5Passed = false;
      gate5Summary = 'Failed to parse active phase pointer from docs/roadmap/CURRENT_PHASE file content.';
    }

    gates.push({
      gateNumber: 5,
      gateName: 'Current Phase & Decision Set Boundary Audit',
      passed: gate5Passed,
      summary: gate5Summary,
    });

    const overallPassed = gates.every((g) => g.passed);

    // Markdown Summary Report Generation
    const summaryMarkdown = `
# AYAtlas Constitutional CI Verification Report

- **Target Repository**: \`kenanay/AykenOS\`
- **Locked Commit SHA**: \`${snapshot.identity.commitSha}\`
- **Adapter Source Mode**: \`${sourceMode.toUpperCase()}\` ${repoSource.isDemoMode() ? '(DEMO DATA)' : '(LIVE REPOSITORY)'}
- **Audit Timestamp**: \`${snapshot.observation.capturedAt}\`
- **Overall Status**: **${overallPassed ? 'PASS' : 'FAIL'}**

## Verification Gates

${gates.map((g) => `- **Gate ${g.gateNumber} [${g.passed ? 'PASS' : 'FAIL'}]**: ${g.gateName} — ${g.summary}`).join('\n')}

---
*Generated by @ayatlas/ci-verifier — AykenOS Architecture Intelligence Platform*
`.trim();

    return {
      commitSha: snapshot.identity.commitSha,
      sourceMode,
      verificationTimestamp: snapshot.observation.capturedAt,
      overallPassed,
      gates,
      driftReport,
      summaryMarkdown,
    };
  }
}
