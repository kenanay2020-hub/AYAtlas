import { describe, expect, it } from 'vitest';
import { LocalReadOnlyRepositorySource } from './local.js';

describe('local repository boundary', () => {
  it('rejects paths outside the configured repository root', async () => {
    const source = new LocalReadOnlyRepositorySource(process.cwd());
    await expect(source.getFile('../outside-secret', 'main')).rejects.toThrow(/escapes/);
  });
});
