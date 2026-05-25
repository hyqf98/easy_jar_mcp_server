export {
  checkJavaEnvironment,
  decompileClass,
  decompileJar,
  getMavenProjectInfo,
  resolveClassFromProject,
  JavaDecompiler,
} from './decompilers/java-decompiler.js';

export { FrontendDecompiler, frontendDecompiler } from './decompilers/frontend-decompiler.js';
export { registry, getStrategy, decompile } from './decompilers/index.js';
export type { IDecompiler, DecompilerType, DecompileTarget } from './decompilers/index.js';
