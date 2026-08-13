import { ChangeIntelligenceEngine, type SemanticChangeItem } from '@ayatlas/change-intelligence';
import type { IngestedRepositorySnapshot } from '@ayatlas/repository-ingestor';
import { RepositoryIngestor } from '@ayatlas/repository-ingestor';
import type { CommitHistorySource } from '@ayatlas/github-reader';

export interface HistoricalSnapshot {
  snapshot: IngestedRepositorySnapshot;
  committedAt: string;
  message?: string;
}

export type EvolutionEventType = 'COMPONENT_INTRODUCED' | 'COMPONENT_REMOVED' | 'ABI_CHANGED' | 'PHASE_CHANGED' | 'EVIDENCE_CHANGED' | 'SUBSYSTEM_ACTIVITY';

export interface ArchitectureEvolutionEvent {
  id: string;
  type: EvolutionEventType;
  commitSha: string;
  committedAt: string;
  title: string;
  paths: string[];
  severity: 'INFORMATIONAL' | 'REVIEW' | 'CRITICAL';
  grantsNewAuthority: false;
}

export interface ArchitectureEvolutionTimeline {
  fromCommit: string;
  toCommit: string;
  events: ArchitectureEvolutionEvent[];
  subsystemActivity: Record<string, number>;
}

const subsystemOf = (path: string) => path.split('/')[0] || 'root';

export class ArchitectureEvolutionEngine {
  async ingestHistory(source: CommitHistorySource, limit = 20): Promise<ArchitectureEvolutionTimeline> {
    const commits = (await source.getCommitHistory(limit)).reverse();
    const ingestor = new RepositoryIngestor(source);
    const history: HistoricalSnapshot[] = [];
    for (const commit of commits) {
      history.push({
        snapshot: await ingestor.ingestSnapshot(commit.sha, 'github', commit.committedAt),
        committedAt: commit.committedAt,
        message: commit.message,
      });
    }
    return this.buildTimeline(history);
  }

  buildTimeline(history: HistoricalSnapshot[]): ArchitectureEvolutionTimeline {
    if (history.length < 2) throw new Error('Architecture evolution requires at least two ordered snapshots.');
    const ordered = [...history].sort((a, b) => a.committedAt.localeCompare(b.committedAt));
    const events: ArchitectureEvolutionEvent[] = [];
    const subsystemActivity: Record<string, number> = {};
    const changeEngine = new ChangeIntelligenceEngine();

    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      const report = changeEngine.compareSnapshots(previous.snapshot, current.snapshot);
      for (const change of report.changes) {
        subsystemActivity[subsystemOf(change.path)] = (subsystemActivity[subsystemOf(change.path)] || 0) + 1;
        events.push(this.toEvent(change, current));
      }
    }

    return {
      fromCommit: ordered[0].snapshot.identity.commitSha,
      toCommit: ordered.at(-1)!.snapshot.identity.commitSha,
      events: events.sort((a, b) => a.committedAt.localeCompare(b.committedAt) || a.id.localeCompare(b.id)),
      subsystemActivity,
    };
  }

  findFirstAppearance(timeline: ArchitectureEvolutionTimeline, term: string): ArchitectureEvolutionEvent | undefined {
    const normalized = term.toLowerCase();
    return timeline.events.find((event) => event.type === 'COMPONENT_INTRODUCED' && event.paths.some((path) => path.toLowerCase().includes(normalized)));
  }

  mostActiveSubsystems(timeline: ArchitectureEvolutionTimeline, limit = 5): Array<{ subsystem: string; changes: number }> {
    return Object.entries(timeline.subsystemActivity)
      .map(([subsystem, changes]) => ({ subsystem, changes }))
      .sort((a, b) => b.changes - a.changes || a.subsystem.localeCompare(b.subsystem))
      .slice(0, limit);
  }

  private toEvent(change: SemanticChangeItem, current: HistoricalSnapshot): ArchitectureEvolutionEvent {
    const isAbi = change.path.startsWith('shared/abi/');
    const isPhase = change.path === 'docs/roadmap/CURRENT_PHASE';
    const isEvidence = change.path.startsWith('proofd/') || change.path.includes('evidence') || change.path.includes('verification');
    const type: EvolutionEventType = isAbi ? 'ABI_CHANGED' : isPhase ? 'PHASE_CHANGED' : isEvidence ? 'EVIDENCE_CHANGED' : change.changeType === 'ADDED' ? 'COMPONENT_INTRODUCED' : change.changeType === 'DELETED' ? 'COMPONENT_REMOVED' : 'SUBSYSTEM_ACTIVITY';
    return {
      id: `${current.snapshot.identity.commitSha}:${change.changeType}:${change.path}`,
      type,
      commitSha: current.snapshot.identity.commitSha,
      committedAt: current.committedAt,
      title: `${change.changeType}: ${change.path}`,
      paths: [change.path],
      severity: isAbi ? 'CRITICAL' : change.classification === 'POTENTIAL_CONTRADICTION' ? 'CRITICAL' : change.classification.includes('REVIEW') || isPhase ? 'REVIEW' : 'INFORMATIONAL',
      grantsNewAuthority: false,
    };
  }
}
