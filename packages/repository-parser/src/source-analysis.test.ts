import { describe, expect, it } from 'vitest';
import { analyzeSourceFile } from './source-analysis.js';

describe('language-aware source analysis', () => {
  it('extracts TypeScript symbols and imports with lines', () => {
    const result = analyzeSourceFile('src/a.ts', "import { b } from './b';\nexport function run() {}");
    expect(result.dependencies[0]).toMatchObject({ specifier: './b', line: 1 });
    expect(result.symbols[0]).toMatchObject({ name: 'run', kind: 'FUNCTION', line: 2 });
  });
  it('extracts Rust traits and uses', () => expect(analyzeSourceFile('lib.rs', 'use crate::abi;\npub trait Execute {}').symbols[0].kind).toBe('TRAIT'));
  it('extracts C includes and syscall definitions', () => expect(analyzeSourceFile('abi.h', '#include "types.h"\n#define SYS_EXEC 3').symbols[0].kind).toBe('SYSCALL'));
});
