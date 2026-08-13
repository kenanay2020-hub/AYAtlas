import type { ReadOnlyRepositorySource } from '@ayatlas/github-reader';
import {
  type RepositorySnapshot,
  type DerivedArtifactEnvelope,
  createArtifactEnvelope,
} from '@ayatlas/snapshot-model';
import type { KnowledgeNode, KnowledgeEdge, KnowledgeGraph, KnowledgeAssertion } from '@ayatlas/knowledge-model';
import { parsePhasePointer } from '@ayatlas/authority-resolver';
import { analyzeSourceFile } from '@ayatlas/repository-parser';
import { FileClassifier } from './repository-classifier.js';

export * from './repository-classifier.js';

export interface Stage1Payload {
  rawFiles: { path: string; content: string; sha: string }[];
}

export interface Stage2Payload {
  currentPhase: number;
  phaseTitle: string;
  subsystems: { name: string; path: string }[];
}

export interface Stage3Payload {
  entities: KnowledgeNode[];
  relations: KnowledgeEdge[];
}

export interface Stage4Payload {
  layers: {
    name: string;
    description: string;
    components: string[];
  }[];
}

export interface Stage5Payload {
  graph: KnowledgeGraph;
}

export interface PipelineExecutionResult {
  s1: DerivedArtifactEnvelope<Stage1Payload>;
  s2: DerivedArtifactEnvelope<Stage2Payload>;
  s3: DerivedArtifactEnvelope<Stage3Payload>;
  s4: DerivedArtifactEnvelope<Stage4Payload>;
  s5: DerivedArtifactEnvelope<Stage5Payload>;
}

export class KnowledgePipelineEngine {
  private source: ReadOnlyRepositorySource;
  private classifier: FileClassifier;

  constructor(source: ReadOnlyRepositorySource) {
    this.source = source;
    this.classifier = new FileClassifier();
  }

  async runFullPipeline(ref = 'main'): Promise<PipelineExecutionResult> {
    const snapshot = await this.source.getSnapshot(ref);
    const commitSha = snapshot.identity.commitSha;
    const repoName = snapshot.identity.repository;

    // Stage 1: Ingest all relevant files using FileClassifier (removing tree.slice(0, 10))
    const treeRes = await this.source.getTree(ref);
    const tree = treeRes.entries;
    const rawFiles: { path: string; content: string; sha: string }[] = [];

    const relevantEntries = tree.filter((item) => {
      if (item.type !== 'file') return false;
      const category = this.classifier.classify(item.path);
      return this.classifier.isRelevantForKnowledge(category);
    });

    const concurrency = 8;
    for (let offset = 0; offset < relevantEntries.length; offset += concurrency) {
      const batch = relevantEntries.slice(offset, offset + concurrency);
      const results = await Promise.all(batch.map(async (item) => {
        try {
          const fileContent = await this.source.getFile(item.path, commitSha);
          return { path: item.path, content: fileContent.content, sha: fileContent.sha };
        } catch (_e) {
          return null;
        }
      }));
      rawFiles.push(...results.filter((file): file is NonNullable<typeof file> => file !== null));
    }
    rawFiles.sort((a, b) => a.path.localeCompare(b.path));

    const s1Payload: Stage1Payload = { rawFiles };
    const s1Envelope = createArtifactEnvelope(s1Payload, {
      sourceHeadSha: commitSha,
      sourceSnapshotId: repoName + '@' + commitSha,
      pipelineStage: 1,
      generatorVersion: '1.0.0',
      schemaVersion: '1.0.0',
      generatedAt: '2026-08-06T20:00:00Z',
    });

    // Stage 2: Indexing & Structuring with robust phase parsing
    let currentPhase = 24;
    try {
      const currentPhaseContent = await this.source.getFile('docs/roadmap/CURRENT_PHASE', ref);
      const parsed = parsePhasePointer(currentPhaseContent.content);
      if (parsed) {
        currentPhase = parsed.phase;
      }
    } catch (_e) {
      // fallback default
    }

    // Dynamically discover subsystems from ingested file paths
    const subsystemSet = new Set<string>();
    for (const file of rawFiles) {
      const parts = file.path.split('/');
      if (parts.length > 1) {
        subsystemSet.add(parts[0]);
      }
    }

    const discoveredSubsystems = Array.from(subsystemSet).map((name) => ({
      name,
      path: `${name}/`,
    }));

    const s2Payload: Stage2Payload = {
      currentPhase,
      phaseTitle: `Phase-${currentPhase} — Architecture Substrate Execution & Verification`,
      subsystems: discoveredSubsystems.length > 0 ? discoveredSubsystems : [
        { name: 'bootloader', path: 'bootloader/' },
        { name: 'kernel', path: 'kernel/' },
        { name: 'shared-abi', path: 'shared/abi' },
        { name: 'userspace', path: 'userspace/' },
        { name: 'ayken-core', path: 'ayken-core/' },
        { name: 'proofd', path: 'proofd/' },
      ],
    };
    const s2Envelope = createArtifactEnvelope(s2Payload, {
      sourceHeadSha: commitSha,
      sourceSnapshotId: repoName + '@' + commitSha,
      pipelineStage: 2,
      generatorVersion: '1.0.0',
      schemaVersion: '1.0.0',
      generatedAt: '2026-08-06T20:00:00Z',
    });

    // Stage 3: repository-derived entities and relations. No component is marked
    // implemented unless a source path exists in the locked snapshot.
    const categoryFor = (path: string): KnowledgeNode['category'] => {
      if (path.startsWith('kernel/')) return 'ring0';
      if (path.startsWith('shared/abi')) return 'abi';
      if (path.startsWith('userspace/')) return 'ring3';
      if (path.startsWith('proofd/') || path.includes('verification')) return 'verification';
      if (path.startsWith('.github/')) return 'ci';
      if (path.startsWith('docs/')) return 'governance';
      if (path.includes('abdf') || path.includes('bcib')) return 'substrate';
      return 'tooling';
    };
    const nodeId = (value: string) => value.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
    const sourceFor = (path: string) => ({
      sourceType: (path.startsWith('docs/') ? 'CANONICAL_DOCUMENT' : 'SOURCE_CODE') as 'CANONICAL_DOCUMENT' | 'SOURCE_CODE',
      repository: repoName,
      ref,
      headSha: commitSha,
      path,
    });
    const entities: KnowledgeNode[] = rawFiles.map((file) => {
      const category = categoryFor(file.path);
      return {
        id: `file-${nodeId(file.path)}`,
        label: file.path.split('/').pop() || file.path,
        entityType: file.path.startsWith('docs/') ? 'DOCUMENT' : 'SOURCE_FILE',
        category,
        description: `Observed repository file at ${file.path}.`,
        status: {
          implementation: file.path.startsWith('docs/') ? 'ABSENT' : 'IMPLEMENTED',
          authority: category === 'abi' ? 'FROZEN' : category === 'ring0' ? 'ACTIVE_AUTHORITY' : category === 'ring3' ? 'BOUNDED_AUTHORITY' : 'NO_AUTHORITY',
          evidence: 'OBSERVED_ARTIFACT',
        },
        sources: [sourceFor(file.path)],
        metadata: { contentSha: file.sha },
      };
    });
    const subsystemNodes: KnowledgeNode[] = discoveredSubsystems.map((subsystem) => ({
      id: `subsystem-${nodeId(subsystem.name)}`,
      label: subsystem.name,
      entityType: 'COMPONENT',
      category: categoryFor(subsystem.path),
      description: `Repository-derived subsystem containing ${rawFiles.filter((f) => f.path.startsWith(subsystem.path)).length} analyzed files.`,
      status: { implementation: 'IMPLEMENTED', authority: 'NO_AUTHORITY', evidence: 'OBSERVED_ARTIFACT' },
      sources: rawFiles.filter((f) => f.path.startsWith(subsystem.path)).slice(0, 3).map((f) => sourceFor(f.path)),
    }));
    entities.unshift(...subsystemNodes);

    const relations: KnowledgeEdge[] = rawFiles.map((file) => ({
      id: `contains-${nodeId(file.path)}`,
      sourceId: `subsystem-${nodeId(file.path.split('/')[0])}`,
      targetId: `file-${nodeId(file.path)}`,
      relation: 'CONTAINS',
      confidence: 'EXACT',
      sources: [sourceFor(file.path)],
    }));

    const fileByBasename = new Map(rawFiles.map((file) => [file.path.split('/').pop()?.replace(/\.[^.]+$/, ''), file]));
    for (const file of rawFiles) {
      const analysis = analyzeSourceFile(file.path, file.content);
      for (const dependency of analysis.dependencies) {
        const target = Array.from(fileByBasename.entries()).find(([name]) => name && dependency.specifier.includes(name))?.[1];
        if (!target || target.path === file.path) continue;
        relations.push({
          id: `depends-${nodeId(file.path)}-${nodeId(target.path)}`,
          sourceId: `file-${nodeId(file.path)}`,
          targetId: `file-${nodeId(target.path)}`,
          relation: 'DEPENDS_ON',
          confidence: 'SUPPORTED',
          sources: [sourceFor(file.path)],
        });
      }
    }

    const s3Payload: Stage3Payload = { entities, relations };
    const s3Envelope = createArtifactEnvelope(s3Payload, {
      sourceHeadSha: commitSha,
      sourceSnapshotId: repoName + '@' + commitSha,
      pipelineStage: 3,
      generatorVersion: '1.0.0',
      schemaVersion: '1.0.0',
      generatedAt: '2026-08-06T20:00:00Z',
    });

    // Stage 4: Architecture Modeling
    const layerDefinitions = [
      { name: 'Ring0 Kernel', category: 'ring0', description: 'Kernel mechanism files observed in the snapshot.' },
      { name: 'Syscall Boundary', category: 'abi', description: 'Shared ABI files observed in the snapshot.' },
      { name: 'Ring3 Policy', category: 'ring3', description: 'Userspace policy files observed in the snapshot.' },
      { name: 'Data Substrate', category: 'substrate', description: 'Typed substrate files observed in the snapshot.' },
      { name: 'Verification', category: 'verification', description: 'Evidence and verification files observed in the snapshot.' },
      { name: 'Governance', category: 'governance', description: 'Canonical governance documents observed in the snapshot.' },
    ] as const;
    const s4Payload: Stage4Payload = {
      layers: layerDefinitions.map((layer) => ({
        name: layer.name,
        description: layer.description,
        components: entities.filter((node) => node.entityType === 'SOURCE_FILE' && node.category === layer.category).map((node) => node.id),
      })).filter((layer) => layer.components.length > 0),
    };
    const s4Envelope = createArtifactEnvelope(s4Payload, {
      sourceHeadSha: commitSha,
      sourceSnapshotId: repoName + '@' + commitSha,
      pipelineStage: 4,
      generatorVersion: '1.0.0',
      schemaVersion: '1.0.0',
      generatedAt: '2026-08-06T20:00:00Z',
    });

    // Stage 5: Knowledge Graph Assembly
    const phasePointer = rawFiles.find((file) => file.path === 'docs/roadmap/CURRENT_PHASE');
    const assertions: KnowledgeAssertion[] = phasePointer ? [{
      id: `assert-phase-${currentPhase}`,
      subjectId: `file-${nodeId(phasePointer.path)}`,
      predicate: 'DECLARES_CURRENT_PHASE',
      literalValue: currentPhase,
      kind: 'CANONICAL_STATUS',
      confidence: 'EXACT',
      supportingSources: [sourceFor(phasePointer.path)],
    }] : [];

    const graph: KnowledgeGraph = {
      nodes: entities,
      edges: relations,
      assertions,
    };
    const s5Payload: Stage5Payload = { graph };
    const s5Envelope = createArtifactEnvelope(s5Payload, {
      sourceHeadSha: commitSha,
      sourceSnapshotId: repoName + '@' + commitSha,
      pipelineStage: 5,
      generatorVersion: '1.0.0',
      schemaVersion: '1.0.0',
      generatedAt: '2026-08-06T20:00:00Z',
    });

    return {
      s1: s1Envelope,
      s2: s2Envelope,
      s3: s3Envelope,
      s4: s4Envelope,
      s5: s5Envelope,
    };
  }
}
