import { describe, expect, it } from 'vitest';
import { ConstitutionalQueryEngine } from './QueryEngine.js';

describe('grounded query planning', () => {
  const engine = new ConstitutionalQueryEngine();
  it('separates intent and entities before retrieval', () => {
    expect(engine.createQueryPlan('Semantic CLI hangi yetkiye sahip?')).toMatchObject({ intent: 'POLICY_RUNTIME', entities: ['semantic-cli'] });
  });
  it('classifies historical questions independently', () => {
    expect(engine.createQueryPlan('proofd ilk hangi commit içinde göründü?').intent).toBe('EVOLUTION');
  });
});
