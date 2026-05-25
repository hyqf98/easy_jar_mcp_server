import path from 'path';
import fs from 'fs';
import { IDecompiler, DecompilerType, DecompileTarget, DecompileResult, FrontendProjectInfo, DependencyInfo, ModuleInfo, ModuleFileInfo, SourceMapInfo } from '../../types/index.js';

export class FrontendDecompiler implements IDecompiler {
  readonly type: DecompilerType = 'frontend';
  readonly supportedExtensions = ['.js', '.ts', '.vue', '.jsx', '.tsx', '.mjs', '.cjs'];

  canHandle(target: DecompileTarget): boolean {
    if (target.type === 'frontend') return true;
    if (target.filePath) {
      const ext = path.extname(target.filePath).toLowerCase();
      return this.supportedExtensions.includes(ext);
    }
    return false;
  }

  async decompile(target: DecompileTarget, options?: Record<string, unknown>): Promise<DecompileResult> {
    try {
      const projectPath = target.projectPath || (options?.projectPath as string);
      const filePath = target.filePath || (options?.filePath as string);

      if (filePath) {
        return this.readSourceFile(filePath);
      }

      if (!projectPath) {
        return {
          className: target.identifier,
          source: '',
          decompiler: 'source',
          success: false,
          error: '请指定 projectPath 或 filePath',
        };
      }

      return this.readModuleFromProject(target.identifier, projectPath, options);
    } catch (error: any) {
      return {
        className: target.identifier,
        source: '',
        decompiler: 'source',
        success: false,
        error: error.message,
      };
    }
  }

  private readSourceFile(filePath: string): DecompileResult {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return {
        className: resolved,
        source: '',
        decompiler: 'source',
        success: false,
        error: `文件不存在: ${resolved}`,
      };
    }

    const ext = path.extname(resolved).toLowerCase();
    let source = fs.readFileSync(resolved, 'utf-8');

    if (ext === '.vue') {
      source = this.parseVueSfc(source, resolved);
    }

    const mapPath = resolved + '.map';
    if (fs.existsSync(mapPath)) {
      const mapContent = this.readSourceMap(mapPath);
      if (mapContent?.sourcesContent?.length) {
        const originalSources = mapContent.sourcesContent
          .filter((s): s is string => s !== null)
          .join('\n\n// ========== separator ==========\n\n');
        if (originalSources) {
          source = `// ===== 原始源码 (from sourcemap) =====\n\n${originalSources}\n\n// ===== 编译后代码 =====\n\n${source}`;
        }
      }
    }

    return {
      className: resolved,
      source,
      decompiler: 'source',
      success: true,
    };
  }

  private async readModuleFromProject(
    moduleName: string,
    projectPath: string,
    options?: Record<string, unknown>,
  ): Promise<DecompileResult> {
    const resolvedProject = path.resolve(projectPath);
    const moduleDir = path.join(resolvedProject, 'node_modules', moduleName);

    if (!fs.existsSync(moduleDir)) {
      return {
        className: moduleName,
        source: '',
        decompiler: 'source',
        success: false,
        error: `模块 ${moduleName} 未安装在 ${resolvedProject}/node_modules/ 中`,
      };
    }

    const subPath = (options?.filePath as string) || (options?.subPath as string);
    if (subPath) {
      const targetFile = path.join(moduleDir, subPath);
      if (!fs.existsSync(targetFile)) {
        return {
          className: `${moduleName}/${subPath}`,
          source: '',
          decompiler: 'source',
          success: false,
          error: `文件不存在: ${targetFile}`,
        };
      }
      return this.readSourceFile(targetFile);
    }

    const pkgJsonPath = path.join(moduleDir, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) {
      return {
        className: moduleName,
        source: '',
        decompiler: 'source',
        success: false,
        error: `模块 ${moduleName} 缺少 package.json`,
      };
    }

    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
    const mainFile = this.resolveMainFile(moduleDir, pkg);

    if (!mainFile) {
      return {
        className: moduleName,
        source: '',
        decompiler: 'source',
        success: false,
        error: `模块 ${moduleName} 找不到入口文件`,
      };
    }

    let source = fs.readFileSync(mainFile, 'utf-8');
    const ext = path.extname(mainFile).toLowerCase();

    if (ext === '.vue') {
      source = this.parseVueSfc(source, mainFile);
    }

    const mapPath = mainFile + '.map';
    let sourceMapUsed = false;
    if (fs.existsSync(mapPath)) {
      const mapContent = this.readSourceMap(mapPath);
      if (mapContent?.sourcesContent?.length) {
        const originalSources = mapContent.sourcesContent
          .filter((s): s is string => s !== null)
          .join('\n\n// ========== separator ==========\n\n');
        if (originalSources) {
          sourceMapUsed = true;
          source = `// 模块: ${moduleName}@${pkg.version || 'unknown'}\n// 入口: ${mainFile}\n// 包含 sourcemap 原始源码\n\n// ===== 原始源码 (from sourcemap) =====\n\n${originalSources}\n\n// ===== 编译后代码 =====\n\n${source}`;
        }
      }
    }

    if (!sourceMapUsed) {
      source = `// 模块: ${moduleName}@${pkg.version || 'unknown'}\n// 入口: ${mainFile}\n\n${source}`;
    }

    return {
      className: moduleName,
      source,
      decompiler: 'source',
      success: true,
    };
  }

  resolveMainFile(moduleDir: string, pkg: any): string | null {
    const candidates: string[] = [];

    if (pkg.exports) {
      const exports = pkg.exports;
      if (typeof exports === 'string') {
        candidates.push(exports);
      } else if (typeof exports === 'object') {
        if (exports['.']?.import) {
          const imp = exports['.'].import;
          candidates.push(typeof imp === 'string' ? imp : imp.default);
        }
        if (exports['.']?.default) {
          candidates.push(exports['.'].default);
        }
        if (exports['.']?.require) {
          const req = exports['.'].require;
          candidates.push(typeof req === 'string' ? req : req.default);
        }
      }
    }

    if (pkg.module) candidates.push(pkg.module);
    if (pkg.main) candidates.push(pkg.main);
    if (pkg.types || pkg.typings) candidates.push(pkg.types || pkg.typings);

    candidates.push('index.js', 'index.ts', 'index.mjs', 'index.cjs');

    for (const candidate of candidates) {
      if (!candidate) continue;
      const fullPath = path.resolve(moduleDir, candidate);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        return fullPath;
      }
    }

    return null;
  }

  readSourceMap(mapPath: string): SourceMapInfo | null {
    try {
      const content = fs.readFileSync(mapPath, 'utf-8');
      return JSON.parse(content) as SourceMapInfo;
    } catch {
      return null;
    }
  }

  parseVueSfc(content: string, filePath: string): string {
    const templateMatch = content.match(/<template[^>]*>([\s\S]*?)<\/template>/);
    const scriptMatch = content.match(/<script[^>]*>([\s\S]*?)<\/script>/);
    const styleMatch = content.match(/<style[^>]*>([\s\S]*?)<\/style>/);

    let result = `// Vue SFC: ${path.basename(filePath)}\n\n`;

    if (templateMatch) {
      result += `// ===== template =====\n${templateMatch[1].trim()}\n\n`;
    }

    if (scriptMatch) {
      result += `// ===== script =====\n${scriptMatch[1].trim()}\n\n`;
    }

    if (styleMatch) {
      result += `// ===== style =====\n${styleMatch[1].trim()}\n\n`;
    }

    return result;
  }

  analyzeFrontendProject(projectPath: string): FrontendProjectInfo {
    const resolved = path.resolve(projectPath);
    const pkgJsonPath = path.join(resolved, 'package.json');

    if (!fs.existsSync(pkgJsonPath)) {
      return {
        projectPath: resolved,
        totalPackages: 0,
        dependencies: [],
        devDependencies: [],
        error: 'package.json 不存在',
      };
    }

    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
    const nodeModulesPath = path.join(resolved, 'node_modules');
    const nodeModulesExists = fs.existsSync(nodeModulesPath);

    const resolveDeps = (deps: Record<string, string> = {}): DependencyInfo[] => {
      return Object.entries(deps).map(([name, version]) => {
        const depPath = path.join(nodeModulesPath, name);
        const installed = fs.existsSync(depPath);
        let resolvedVersion = version;

        if (installed) {
          const depPkgPath = path.join(depPath, 'package.json');
          if (fs.existsSync(depPkgPath)) {
            try {
              const depPkg = JSON.parse(fs.readFileSync(depPkgPath, 'utf-8'));
              resolvedVersion = depPkg.version || version;
            } catch {}
          }
        }

        return {
          name,
          version: resolvedVersion,
          installed,
          path: installed ? depPath : undefined,
        };
      });
    };

    const dependencies = resolveDeps(pkg.dependencies);
    const devDependencies = resolveDeps(pkg.devDependencies);

    let framework: string | undefined;
    if (pkg.dependencies?.vue || pkg.devDependencies?.vue) framework = 'Vue';
    else if (pkg.dependencies?.react || pkg.devDependencies?.react) framework = 'React';
    else if (pkg.dependencies?.svelte || pkg.devDependencies?.svelte) framework = 'Svelte';
    else if (pkg.dependencies?.angular || pkg.devDependencies?.['@angular/core']) framework = 'Angular';
    else if (pkg.dependencies?.next || pkg.devDependencies?.next) framework = 'Next.js';
    else if (pkg.dependencies?.nuxt || pkg.devDependencies?.nuxt) framework = 'Nuxt';

    return {
      projectPath: resolved,
      name: pkg.name,
      version: pkg.version,
      description: pkg.description,
      framework,
      totalPackages: dependencies.length + devDependencies.length,
      dependencies,
      devDependencies,
    };
  }

  analyzeModule(modulePath: string): ModuleInfo {
    const resolved = path.resolve(modulePath);
    const pkgJsonPath = path.join(resolved, 'package.json');

    let name = path.basename(resolved);
    let version: string | undefined;
    let description: string | undefined;
    let mainEntry: string | undefined;
    let moduleEntry: string | undefined;
    let typesEntry: string | undefined;

    if (fs.existsSync(pkgJsonPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
      name = pkg.name || name;
      version = pkg.version;
      description = pkg.description;
      mainEntry = pkg.main;
      moduleEntry = pkg.module;
      typesEntry = pkg.types || pkg.typings;
    }

    const files = this.listFilesRecursive(resolved, 3);

    const hasSourceMap = files.some(f =>
      f.path.endsWith('.js.map') || f.path.endsWith('.mjs.map')
    );

    return {
      name,
      version,
      description,
      mainEntry,
      moduleEntry,
      typesEntry,
      files,
      hasSourceMap,
    };
  }

  private listFilesRecursive(dir: string, maxDepth: number, basePath: string = ''): ModuleFileInfo[] {
    const results: ModuleFileInfo[] = [];

    if (maxDepth <= 0) return results;
    if (!fs.existsSync(dir)) return results;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return results;
    }

    const skipDirs = new Set(['node_modules', '.git', '__pycache__', '.cache', 'dist', 'build', '.nuxt', '.next']);

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relativePath = basePath ? `${basePath}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        results.push(...this.listFilesRecursive(fullPath, maxDepth - 1, relativePath));
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        const stat = fs.statSync(fullPath);

        let fileType: ModuleFileInfo['type'] = 'other';
        if (ext === '.js' || ext === '.mjs' || ext === '.cjs') fileType = 'js';
        else if (ext === '.ts' || ext === '.tsx') fileType = 'ts';
        else if (ext === '.vue') fileType = 'vue';
        else if (ext === '.css' || ext === '.scss' || ext === '.less') fileType = 'css';
        else if (ext === '.json') fileType = 'json';
        else if (ext === '.map') fileType = 'map';
        else if (ext === '.d.ts') fileType = 'dts';

        results.push({
          path: relativePath,
          name: entry.name,
          size: stat.size,
          type: fileType,
        });
      }
    }

    return results;
  }

  readModuleFile(modulePath: string, relativePath: string): DecompileResult {
    const fullPath = path.resolve(modulePath, relativePath);

    if (!fs.existsSync(fullPath)) {
      return {
        className: relativePath,
        source: '',
        decompiler: 'source',
        success: false,
        error: `文件不存在: ${fullPath}`,
      };
    }

    let source = fs.readFileSync(fullPath, 'utf-8');
    const ext = path.extname(fullPath).toLowerCase();

    if (ext === '.vue') {
      source = this.parseVueSfc(source, fullPath);
    }

    if (ext === '.map') {
      try {
        const map = JSON.parse(source);
        if (map.sourcesContent) {
          const originalSources = map.sourcesContent
            .filter((s: string | null): s is string => s !== null)
            .map((s: string, i: number) => {
              const srcName = map.sources?.[i] || `source_${i}`;
              return `// ===== ${srcName} =====\n${s}`;
            })
            .join('\n\n');

          source = `// SourceMap 解析结果\n// file: ${map.file || 'unknown'}\n// sources: ${(map.sources || []).join(', ')}\n\n${originalSources}`;
        }
      } catch {}
    } else {
      const mapPath = fullPath + '.map';
      if (fs.existsSync(mapPath)) {
        const mapContent = this.readSourceMap(mapPath);
        if (mapContent?.sourcesContent?.length) {
          const originalSources = mapContent.sourcesContent
            .filter((s): s is string => s !== null)
            .join('\n\n// ========== separator ==========\n\n');
          if (originalSources) {
            source = `// ===== 原始源码 (from sourcemap) =====\n\n${originalSources}\n\n// ===== 编译后代码 =====\n\n${source}`;
          }
        }
      }
    }

    return {
      className: relativePath,
      source,
      decompiler: 'source',
      success: true,
    };
  }
}

export const frontendDecompiler = new FrontendDecompiler();
