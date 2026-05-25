import { IDecompiler, DecompilerType, DecompileTarget, DecompileResult } from '../../types/index.js';

class DecompilerRegistry {
  private strategies: Map<DecompilerType, IDecompiler> = new Map();

  register(strategy: IDecompiler): void {
    this.strategies.set(strategy.type, strategy);
  }

  get(type: DecompilerType): IDecompiler | undefined {
    return this.strategies.get(type);
  }

  getAll(): IDecompiler[] {
    return Array.from(this.strategies.values());
  }

  findHandler(target: DecompileTarget): IDecompiler | undefined {
    for (const strategy of this.strategies.values()) {
      if (strategy.canHandle(target)) {
        return strategy;
      }
    }
    return undefined;
  }

  async decompile(target: DecompileTarget, options?: Record<string, unknown>): Promise<DecompileResult> {
    const handler = this.findHandler(target);
    if (!handler) {
      return {
        className: target.identifier,
        source: '',
        decompiler: 'source',
        success: false,
        error: `找不到处理类型 "${target.type}" 的反编译策略`,
      };
    }
    return handler.decompile(target, options);
  }
}

export const registry = new DecompilerRegistry();
