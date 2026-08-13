/** Browser-safe exports. The local adapter intentionally remains Node-only. */
export * from './github.js';

/** Explicit browser stub so shared code can compile without bundling Node's fs. */
export class LocalReadOnlyRepositorySource {
  constructor(_path: string) {
    throw new Error('Local repository access is Node/CLI-only.');
  }
}
