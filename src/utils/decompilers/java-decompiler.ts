import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFile, execSync } from 'child_process';
import { promisify } from 'util';
import { DecompileResult, DecompilerOptions, JavaEnvironment, MavenProjectInfo, DecompileTarget } from '../../types/index.js';
import { classNameToPath, isJdkClass, getJdkModuleName, pathToClassName } from '../class-utils.js';
import { createTempDir, cleanup } from '../temp-manager.js';
import { findEntryByClassName, readEntryAsBuffer } from '../jar-reader.js';
import { parsePomXml } from '../manifest-parser.js';

const execFileAsync = promisify(execFile);

import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let cachedCfrPath: string | null = null;
let javaEnvCache: JavaEnvironment | null = null;

function getCfrJarPath(): string | null {
  if (cachedCfrPath && fs.existsSync(cachedCfrPath)) return cachedCfrPath;

  const paths = [
    path.join(__dirname, '..', '..', 'lib', 'cfr-0.152.jar'),
    path.join(__dirname, '..', '..', '..', 'lib', 'cfr-0.152.jar'),
    path.resolve(process.cwd(), 'lib', 'cfr-0.152.jar'),
  ];

  for (const p of paths) {
    if (fs.existsSync(p)) {
      cachedCfrPath = p;
      return p;
    }
  }
  return null;
}

export function checkJavaEnvironment(): JavaEnvironment {
  if (javaEnvCache) return javaEnvCache;

  const result: JavaEnvironment = {
    javaAvailable: false,
    javapAvailable: false,
    cfrAvailable: false,
  };

  try {
    const version = execSync('java -version 2>&1', { encoding: 'utf-8', timeout: 5000 });
    result.javaAvailable = true;
    const vMatch = version.match(/"(\d+[\.\d]*)"/);
    result.javaVersion = vMatch ? vMatch[1] : undefined;
    result.javaHome = process.env.JAVA_HOME || undefined;
  } catch {}

  try {
    execSync('javap -version 2>&1', { encoding: 'utf-8', timeout: 5000 });
    result.javapAvailable = true;
  } catch {
    try {
      execSync('javap -help 2>&1', { encoding: 'utf-8', timeout: 5000 });
      result.javapAvailable = true;
    } catch {}
  }

  result.cfrAvailable = !!getCfrJarPath();

  javaEnvCache = result;
  return result;
}

function getJavaExecutable(): string {
  const javaHome = process.env.JAVA_HOME;
  if (javaHome) {
    const javaPath = path.join(javaHome, 'bin', 'java');
    if (fs.existsSync(javaPath)) return javaPath;
  }
  return 'java';
}

function getJavapExecutable(): string {
  const javaHome = process.env.JAVA_HOME;
  if (javaHome) {
    const javapPath = path.join(javaHome, 'bin', 'javap');
    if (fs.existsSync(javapPath)) return javapPath;
  }
  return 'javap';
}

async function decompileWithCfr(classFilePath: string, options?: DecompilerOptions): Promise<string> {
  const cfrPath = getCfrJarPath();
  if (!cfrPath) throw new Error('CFR 反编译器不可用');

  const java = getJavaExecutable();
  const args = ['-jar', cfrPath, classFilePath, '--extraclasspath', path.dirname(classFilePath)];

  if (options?.extraArgs) {
    args.push(...options.extraArgs);
  }

  const { stdout, stderr } = await execFileAsync(java, args, {
    maxBuffer: 50 * 1024 * 1024,
    timeout: 120000,
  });

  return stdout || stderr;
}

async function decompileWithJavap(classFilePath: string): Promise<string> {
  const javap = getJavapExecutable();
  const args = ['-c', '-p', '-verbose', '-constants', classFilePath];

  const { stdout, stderr } = await execFileAsync(javap, args, {
    maxBuffer: 50 * 1024 * 1024,
    timeout: 120000,
  });

  return stdout || stderr;
}

function resolveClassFromJrtFs(jrtFsJar: string, className: string): string | null {
  try {
    const moduleName = getJdkModuleName(className);
    const classPath = classNameToPath(className);
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(jrtFsJar);
    const modulePath = `/modules/${moduleName}/${classPath}`;
    const entry = zip.getEntry(modulePath);
    if (entry) {
      return jrtFsJar;
    }
  } catch {}
  return null;
}

function searchInProjectLibs(
  className: string,
  projectDir: string,
): { jarPath: string; entryPath: string } | null {
  const libDirs = [
    path.join(projectDir, 'target', 'dependency'),
    path.join(projectDir, 'lib'),
    path.join(projectDir, 'WEB-INF', 'lib'),
  ];

  const classPath = classNameToPath(className);

  for (const libDir of libDirs) {
    if (!fs.existsSync(libDir)) continue;
    const files = fs.readdirSync(libDir);
    for (const file of files) {
      if (!file.endsWith('.jar')) continue;
      const jarPath = path.join(libDir, file);
      try {
        const entry = findEntryByClassName(jarPath, className);
        if (entry) return { jarPath, entryPath: entry };
      } catch {}
    }
  }

  return null;
}

function findClassInMavenProject(
  className: string,
  projectPath?: string,
): { jarPath: string; entryPath: string } | null {
  if (!projectPath) return null;

  const projectDir = path.resolve(projectPath);

  const classPath = classNameToPath(className);

  const targetClasses = path.join(projectDir, 'target', 'classes', classPath);
  if (fs.existsSync(targetClasses)) {
    return { jarPath: '__DIRECTORY__', entryPath: targetClasses };
  }

  const mainJava = path.join(projectDir, 'src', 'main', 'java', classPath);
  if (fs.existsSync(mainJava)) {
    return { jarPath: '__SOURCE__', entryPath: mainJava };
  }

  return searchInProjectLibs(className, projectDir);
}

function searchMavenRepoForClass(_className: string, _repoPath: string): string | null {
  return null;
}

function findClassInMavenRepo(className: string): string | null {
  const home = process.env.HOME || process.env.USERPROFILE;
  if (!home) return null;

  const m2Repo = path.join(home, '.m2', 'repository');
  if (!fs.existsSync(m2Repo)) return null;

  return searchMavenRepoForClass(className, m2Repo);
}

function findJdkClassFile(className: string): string | null {
  const javaHome = process.env.JAVA_HOME;
  if (!javaHome) return null;

  const jrtFsJar = path.join(javaHome, 'lib', 'jrt-fs.jar');
  if (fs.existsSync(jrtFsJar)) {
    return resolveClassFromJrtFs(jrtFsJar, className);
  }

  const jreLibs = [
    path.join(javaHome, 'jre', 'lib', 'rt.jar'),
    path.join(javaHome, 'jre', 'lib', 'jce.jar'),
    path.join(javaHome, 'lib', 'rt.jar'),
  ];

  for (const lib of jreLibs) {
    if (fs.existsSync(lib)) {
      try {
        const entry = findEntryByClassName(lib, className);
        if (entry) return lib;
      } catch {}
    }
  }

  return null;
}

async function decompileJdkClass(
  className: string,
  options?: DecompilerOptions,
): Promise<DecompileResult> {
  const env = checkJavaEnvironment();
  const decompiler = options?.decompiler || 'cfr';

  if (!env.javaAvailable) {
    return {
      className,
      source: '',
      decompiler: decompiler,
      success: false,
      error: 'JDK 内置类需要 Java 环境，当前未检测到 Java',
    };
  }

  const javaHome = process.env.JAVA_HOME;
  const jrtFsJar = javaHome ? path.join(javaHome, 'lib', 'jrt-fs.jar') : null;

  let tempDir: string | null = null;

  try {
    if (jrtFsJar && fs.existsSync(jrtFsJar)) {
      const moduleName = getJdkModuleName(className);
      const classPath = classNameToPath(className);
      const moduleClassPath = `/modules/${moduleName}/${classPath}`;

      const AdmZip = require('adm-zip');
      const zip = new AdmZip(jrtFsJar);
      const entry = zip.getEntry(moduleClassPath);

      if (entry) {
        const buf = entry.getData();
        tempDir = createTempDir('jdk-class-');
        const localClassFile = path.join(tempDir, classPath);
        fs.mkdirSync(path.dirname(localClassFile), { recursive: true });
        fs.writeFileSync(localClassFile, buf);

        let source: string;
        let usedDecompiler: 'cfr' | 'javap';

        if (decompiler === 'cfr' && env.cfrAvailable) {
          try {
            source = await decompileWithCfr(localClassFile, options);
            usedDecompiler = 'cfr';
          } catch {
            source = await decompileWithJavap(localClassFile);
            usedDecompiler = 'javap';
          }
        } else {
          source = await decompileWithJavap(localClassFile);
          usedDecompiler = 'javap';
        }

        return {
          className,
          source,
          decompiler: usedDecompiler,
          success: true,
        };
      }
    }

    if (env.javapAvailable) {
      const javap = getJavapExecutable();
      const args = ['-c', '-p', '-verbose', '-constants', className];

      const { stdout } = await execFileAsync(javap, args, {
        maxBuffer: 50 * 1024 * 1024,
        timeout: 120000,
      });

      return {
        className,
        source: stdout,
        decompiler: 'javap',
        success: true,
      };
    }

    return {
      className,
      source: '',
      decompiler: decompiler,
      success: false,
      error: `无法定位 JDK 类 ${className}，且 javap 不可用`,
    };
  } catch (error: any) {
    return {
      className,
      source: '',
      decompiler: decompiler,
      success: false,
      error: error.message,
    };
  } finally {
    if (tempDir) cleanup(tempDir);
  }
}

export async function decompileClass(
  className: string,
  options?: DecompilerOptions & {
    jarPath?: string;
    projectPath?: string;
  },
): Promise<DecompileResult> {
  const decompiler = options?.decompiler || 'cfr';
  const env = checkJavaEnvironment();

  let classFileToDecompile: string | null = null;
  let tempDir: string | null = null;
  let sourceJar: string | null = null;

  try {
    if (options?.jarPath && options.jarPath !== '__JDK__') {
      sourceJar = options.jarPath;
      const entryPath = findEntryByClassName(options.jarPath, className);
      if (!entryPath) {
        throw new Error(`在 ${options.jarPath} 中找不到类 ${className}`);
      }
      const buf = readEntryAsBuffer(options.jarPath, entryPath);
      tempDir = createTempDir('decompile-');
      classFileToDecompile = path.join(tempDir, classNameToPath(className));
      fs.mkdirSync(path.dirname(classFileToDecompile), { recursive: true });
      fs.writeFileSync(classFileToDecompile, buf);
    } else if (options?.projectPath) {
      const found = findClassInMavenProject(className, options.projectPath);
      if (!found) {
        if (isJdkClass(className)) {
          return decompileJdkClass(className, options);
        }
        throw new Error(`在 Maven 项目 ${options.projectPath} 中找不到类 ${className}`);
      }
      if (found.jarPath === '__SOURCE__') {
        const content = fs.readFileSync(found.entryPath, 'utf-8');
        return {
          className,
          source: content,
          decompiler: 'source',
          success: true,
        };
      }
      if (found.jarPath === '__DIRECTORY__') {
        classFileToDecompile = found.entryPath;
      } else {
        sourceJar = found.jarPath;
        const buf = readEntryAsBuffer(found.jarPath, found.entryPath);
        tempDir = createTempDir('decompile-');
        classFileToDecompile = path.join(tempDir, classNameToPath(className));
        fs.mkdirSync(path.dirname(classFileToDecompile), { recursive: true });
        fs.writeFileSync(classFileToDecompile, buf);
      }
    } else if (isJdkClass(className)) {
      return decompileJdkClass(className, options);
    } else {
      throw new Error(`请指定 jarPath 或 projectPath 来定位类 ${className}`);
    }

    if (!classFileToDecompile || !fs.existsSync(classFileToDecompile)) {
      throw new Error(`无法定位 class 文件: ${className}`);
    }

    let source: string;
    let usedDecompiler: 'cfr' | 'javap';

    if (decompiler === 'cfr' && env.javaAvailable && env.cfrAvailable) {
      try {
        source = await decompileWithCfr(classFileToDecompile, options);
        usedDecompiler = 'cfr';
      } catch (err: any) {
        if (env.javapAvailable) {
          source = await decompileWithJavap(classFileToDecompile);
          usedDecompiler = 'javap';
        } else {
          throw err;
        }
      }
    } else if (env.javapAvailable) {
      source = await decompileWithJavap(classFileToDecompile);
      usedDecompiler = 'javap';
    } else {
      throw new Error('没有可用的反编译器 (需要 Java + CFR 或 javap)');
    }

    return {
      className,
      source,
      decompiler: usedDecompiler,
      success: true,
    };
  } catch (error: any) {
    return {
      className,
      source: '',
      decompiler: decompiler,
      success: false,
      error: error.message,
    };
  } finally {
    if (tempDir) cleanup(tempDir);
  }
}

export async function decompileJar(
  filePath: string,
  options?: { filter?: string; decompiler?: 'cfr' | 'javap' },
): Promise<DecompileResult[]> {
  const env = checkJavaEnvironment();
  if (!env.javaAvailable) {
    return [{
      className: '',
      source: '',
      decompiler: options?.decompiler || 'cfr',
      success: false,
      error: '反编译需要 Java 环境',
    }];
  }

  const { listEntries } = await import('../jar-reader.js');
  const entries = listEntries(filePath, {
    filter: options?.filter,
    type: 'class',
  });

  const results: DecompileResult[] = [];
  const classNameSet = new Set<string>();

  for (const entry of entries) {
    if (entry.directory) continue;
    const cn = pathToClassName(entry.path);

    if (cn.includes('$') && !cn.includes('$Lambda$')) {
      const outerClass = cn.split('$')[0];
      if (classNameSet.has(outerClass)) continue;
    }

    classNameSet.add(cn);

    const result = await decompileClass(cn, {
      jarPath: filePath,
      decompiler: options?.decompiler,
    });
    results.push(result);
  }

  return results;
}

export function getMavenProjectInfo(projectPath: string): MavenProjectInfo {
  const resolved = path.resolve(projectPath);
  const pomPath = path.join(resolved, 'pom.xml');

  const result: MavenProjectInfo = {
    projectPath: resolved,
    pomPath: fs.existsSync(pomPath) ? pomPath : undefined,
    groupId: undefined,
    artifactId: undefined,
    version: undefined,
    packaging: undefined,
    dependencies: [],
    localRepoPath: path.join(os.homedir(), '.m2', 'repository'),
  };

  if (fs.existsSync(pomPath)) {
    const pomContent = fs.readFileSync(pomPath, 'utf-8');
    const pomInfo = parsePomXml(pomContent);
    result.groupId = pomInfo.groupId;
    result.artifactId = pomInfo.artifactId;
    result.version = pomInfo.version;
    result.packaging = pomInfo.packaging;
  }

  return result;
}

export function resolveClassFromProject(
  className: string,
  projectPath: string,
): { type: 'compiled' | 'source' | 'jar' | 'not_found'; path: string } {
  const resolved = path.resolve(projectPath);
  const classPath = classNameToPath(className);

  const compiledClass = path.join(resolved, 'target', 'classes', classPath);
  if (fs.existsSync(compiledClass)) {
    return { type: 'compiled', path: compiledClass };
  }

  const sourceJava = path.join(resolved, 'src', 'main', 'java', classPath.replace(/\.class$/, '.java'));
  if (fs.existsSync(sourceJava)) {
    return { type: 'source', path: sourceJava };
  }

  const found = searchInProjectLibs(className, resolved);
  if (found) {
    return { type: 'jar', path: found.jarPath };
  }

  return { type: 'not_found', path: '' };
}

import { IDecompiler, DecompilerType } from '../../types/index.js';

export class JavaDecompiler implements IDecompiler {
  readonly type: DecompilerType = 'java';
  readonly supportedExtensions = ['.class', '.jar', '.war', '.ear', '.zip'];

  canHandle(target: DecompileTarget): boolean {
    if (target.type === 'java') return true;
    if (target.filePath) {
      const ext = path.extname(target.filePath).toLowerCase();
      return this.supportedExtensions.includes(ext);
    }
    return false;
  }

  async decompile(target: DecompileTarget, options?: Record<string, unknown>): Promise<DecompileResult> {
    return decompileClass(target.identifier, {
      jarPath: target.jarPath || (options?.jarPath as string | undefined),
      projectPath: target.projectPath || (options?.projectPath as string | undefined),
      decompiler: (options?.decompiler as 'cfr' | 'javap') || undefined,
      extraArgs: options?.extraArgs as string[] | undefined,
    });
  }
}
