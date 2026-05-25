import { registry } from './registry.js';
import { JavaDecompiler } from './java-decompiler.js';
import { FrontendDecompiler } from './frontend-decompiler.js';
import { IDecompiler, DecompilerType, DecompileTarget, DecompileResult } from '../../types/index.js';

export type { IDecompiler, DecompilerType, DecompileTarget } from '../../types/index.js';

const javaStrategy = new JavaDecompiler();
const frontendStrategy = new FrontendDecompiler();

registry.register(javaStrategy);
registry.register(frontendStrategy);

export { registry, javaStrategy, frontendStrategy, JavaDecompiler, FrontendDecompiler };

export function getStrategy(type: DecompilerType): IDecompiler | undefined {
  return registry.get(type);
}

export async function decompile(target: DecompileTarget, options?: Record<string, unknown>): Promise<DecompileResult> {
  return registry.decompile(target, options);
}
