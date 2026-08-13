export type SourceLanguage = 'typescript' | 'rust' | 'c' | 'toml' | 'yaml' | 'markdown' | 'unknown';
export interface SourceSymbol { name: string; kind: 'FUNCTION' | 'TYPE' | 'TRAIT' | 'IMPLEMENTATION' | 'MACRO' | 'SYSCALL'; line: number; }
export interface SourceDependency { specifier: string; kind: 'IMPORT' | 'INCLUDE' | 'USE' | 'MANIFEST'; line: number; }
export interface SourceAnalysis { language: SourceLanguage; symbols: SourceSymbol[]; dependencies: SourceDependency[]; }

const languageFor = (path: string): SourceLanguage => path.endsWith('.ts') || path.endsWith('.tsx') || path.endsWith('.js') ? 'typescript'
  : path.endsWith('.rs') ? 'rust' : path.endsWith('.c') || path.endsWith('.h') ? 'c'
  : path.endsWith('.toml') ? 'toml' : path.endsWith('.yaml') || path.endsWith('.yml') ? 'yaml'
  : path.endsWith('.md') ? 'markdown' : 'unknown';

/**
 * Deterministic, non-executing structural analysis. It preserves language and
 * line provenance and deliberately reports unresolved specifiers instead of
 * pretending that macro/preprocessor expansion has happened.
 */
export function analyzeSourceFile(path: string, content: string): SourceAnalysis {
  const language = languageFor(path);
  const symbols: SourceSymbol[] = [];
  const dependencies: SourceDependency[] = [];
  content.split(/\r?\n/).forEach((lineText, index) => {
    const line = index + 1;
    if (language === 'typescript') {
      const dependency = lineText.match(/(?:import|export)\s+(?:[^'\"]+from\s+)?['\"]([^'\"]+)/)?.[1] || lineText.match(/require\(['\"]([^'\"]+)/)?.[1];
      if (dependency) dependencies.push({ specifier: dependency, kind: 'IMPORT', line });
      const symbol = lineText.match(/\b(?:export\s+)?(?:async\s+)?(function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/);
      if (symbol) symbols.push({ name: symbol[2], kind: symbol[1] === 'function' ? 'FUNCTION' : 'TYPE', line });
    } else if (language === 'rust') {
      const dependency = lineText.match(/^\s*(?:pub\s+)?use\s+([^;]+)/)?.[1];
      if (dependency) dependencies.push({ specifier: dependency.trim(), kind: 'USE', line });
      const symbol = lineText.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(fn|struct|enum|trait|impl|macro_rules!)\s*([A-Za-z_][\w]*)?/);
      if (symbol?.[2]) symbols.push({ name: symbol[2], kind: symbol[1] === 'fn' ? 'FUNCTION' : symbol[1] === 'trait' ? 'TRAIT' : symbol[1] === 'impl' ? 'IMPLEMENTATION' : symbol[1] === 'macro_rules!' ? 'MACRO' : 'TYPE', line });
    } else if (language === 'c') {
      const dependency = lineText.match(/^\s*#\s*include\s*[<\"]([^>\"]+)/)?.[1];
      if (dependency) dependencies.push({ specifier: dependency, kind: 'INCLUDE', line });
      const syscall = lineText.match(/^\s*#\s*define\s+(SYS_[A-Z0-9_]+)/)?.[1];
      if (syscall) symbols.push({ name: syscall, kind: 'SYSCALL', line });
      const fn = lineText.match(/^\s*(?:static\s+)?(?:inline\s+)?[\w*\s]+\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*\{/ )?.[1];
      if (fn) symbols.push({ name: fn, kind: 'FUNCTION', line });
    } else if (language === 'toml') {
      const manifestDependency = lineText.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*(?:\{|['\"])/)?.[1];
      if (manifestDependency) dependencies.push({ specifier: manifestDependency, kind: 'MANIFEST', line });
    }
  });
  return { language, symbols, dependencies };
}
