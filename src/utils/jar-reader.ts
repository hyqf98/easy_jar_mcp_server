import path from 'path';
import fs from 'fs';
import AdmZip from 'adm-zip';
import { ZipEntry, ArchiveType, JarAnalysis, PomProperties } from '../types/index.js';
import { getEntryType, isClassFile, pathToClassName, getPackage, matchFilter, getArchiveType, formatFileSize } from './class-utils.js';
import { parseManifest, parsePomProperties } from './manifest-parser.js';

const TEXT_EXTENSIONS = new Set([
  '.java', '.xml', '.properties', '.yaml', '.yml', '.json', '.txt', '.md',
  '.html', '.htm', '.css', '.js', '.ts', '.svg', '.MF', '.mf', '.tld',
  '.jsp', '.jspx', '.tag', '.tags', '.sql', '.dtd', '.xsd', '.xsl',
  '.xslt', '.wsdl', '.soap', '.pom', '.gradle', '.MF',
]);

function isTextFile(entryPath: string): boolean {
  const ext = path.extname(entryPath).toLowerCase();
  return TEXT_EXTENSIONS.has(ext) || entryPath.toUpperCase().endsWith('MANIFEST.MF');
}

function getEntriesFromZip(zip: AdmZip, filter?: string, type?: string): ZipEntry[] {
  const entries = zip.getEntries();
  const result: ZipEntry[] = [];

  for (const entry of entries) {
    const entryPath = entry.entryName;
    const entryType = getEntryType(entryPath);

    if (type && entryType !== type) continue;
    if (!matchFilter(filter, entryPath)) continue;

    result.push({
      path: entryPath,
      name: path.basename(entryPath),
      directory: entry.isDirectory,
      size: entry.header.size,
      compressedSize: entry.header.compressedSize,
      date: entry.header.time ? new Date(entry.header.time).toISOString() : '',
      type: entryType,
      package: isClassFile(entryPath) ? getPackage(entryPath) : undefined,
    });
  }

  return result;
}

function openArchive(filePath: string): AdmZip {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`文件不存在: ${resolved}`);
  }
  return new AdmZip(resolved);
}

export function listEntries(filePath: string, options?: { filter?: string; type?: string }): ZipEntry[] {
  const zip = openArchive(filePath);
  return getEntriesFromZip(zip, options?.filter, options?.type);
}

export function readEntry(filePath: string, entryPath: string, encoding?: string): string {
  const zip = openArchive(filePath);
  const entry = zip.getEntry(entryPath);
  if (!entry) {
    throw new Error(`文件条目不存在: ${entryPath} (归档: ${filePath})`);
  }
  if (entry.isDirectory) {
    throw new Error(`不能读取目录条目: ${entryPath}`);
  }
  const content = entry.getData();
  if (isTextFile(entryPath)) {
    return content.toString(encoding || 'utf-8');
  }
  const ext = path.extname(entryPath).toLowerCase();
  if (ext === '.class') {
    return `[二进制 class 文件: ${entryPath}, 大小: ${formatFileSize(content.length)}]\n请使用 decompile_class 工具反编译查看源码`;
  }
  return `[二进制文件: ${entryPath}, 大小: ${formatFileSize(content.length)}, 类型: ${ext || '未知'}]`;
}

export function readEntryAsBuffer(filePath: string, entryPath: string): Buffer {
  const zip = openArchive(filePath);
  const entry = zip.getEntry(entryPath);
  if (!entry) {
    throw new Error(`文件条目不存在: ${entryPath}`);
  }
  return entry.getData();
}

export function extractEntry(filePath: string, entryPath: string, outputPath: string): string {
  const zip = openArchive(filePath);
  const entry = zip.getEntry(entryPath);
  if (!entry) {
    throw new Error(`文件条目不存在: ${entryPath}`);
  }

  const resolvedOutput = path.resolve(outputPath);
  const outputDir = path.dirname(resolvedOutput);
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(resolvedOutput, entry.getData());
  return resolvedOutput;
}

export function extractToDir(filePath: string, outputDir: string, filter?: string): string {
  const zip = openArchive(filePath);
  const resolvedOutput = path.resolve(outputDir);
  fs.mkdirSync(resolvedOutput, { recursive: true });

  const entries = zip.getEntries();
  let count = 0;
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const entryPath = entry.entryName;
    if (!matchFilter(filter, entryPath)) continue;

    const targetPath = path.join(resolvedOutput, entryPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, entry.getData());
    count++;
  }

  return `已提取 ${count} 个文件到 ${resolvedOutput}`;
}

export function analyzeArchive(filePath: string): JarAnalysis {
  const resolved = path.resolve(filePath);
  const stat = fs.statSync(resolved);
  const zip = openArchive(filePath);
  const archiveType = getArchiveType(filePath);

  const allEntries = zip.getEntries();
  const packages = new Set<string>();
  const dependencies: string[] = [];
  const pomProperties: PomProperties[] = [];
  let classCount = 0;
  let resourceCount = 0;
  let directoryCount = 0;
  let isSpringBoot = false;

  let manifest: JarAnalysis['manifest'];

  for (const entry of allEntries) {
    const entryPath = entry.entryName;
    if (entry.isDirectory) {
      directoryCount++;
      continue;
    }

    if (isClassFile(entryPath)) {
      classCount++;
      const pkg = getPackage(entryPath);
      if (pkg) packages.add(pkg);
    } else {
      resourceCount++;
    }

    if (entryPath === 'META-INF/MANIFEST.MF') {
      manifest = parseManifest(entry.getData().toString('utf-8'));
    }

    if (entryPath.includes('pom.properties') && entryPath.includes('META-INF/maven')) {
      const pom = parsePomProperties(entry.getData().toString('utf-8'));
      if (pom.groupId || pom.artifactId) {
        pomProperties.push(pom);
        if (pom.groupId && pom.artifactId && pom.version) {
          dependencies.push(`${pom.groupId}:${pom.artifactId}:${pom.version}`);
        }
      }
    }

    if (entryPath.startsWith('BOOT-INF/') || entryPath.startsWith('WEB-INF/')) {
      isSpringBoot = true;
    }
  }

  if (manifest?.classPath) {
    for (const cp of manifest.classPath.split(/\s+/)) {
      if (cp.trim()) dependencies.push(cp.trim());
    }
  }

  return {
    filePath: resolved,
    fileName: path.basename(resolved),
    type: archiveType,
    size: stat.size,
    manifest,
    pomProperties: pomProperties.length > 0 ? pomProperties : undefined,
    totalEntries: allEntries.length,
    classCount,
    resourceCount,
    directoryCount,
    packages: Array.from(packages).sort(),
    springBoot: isSpringBoot || undefined,
    dependencies: dependencies.length > 0 ? dependencies : undefined,
  };
}

export function findEntryByClassName(filePath: string, className: string): string | null {
  const zip = openArchive(filePath);
  const classPath = className.replace(/\./g, '/') + '.class';

  let directEntry = zip.getEntry(classPath);
  if (directEntry) return classPath;

  directEntry = zip.getEntry(`BOOT-INF/classes/${classPath}`);
  if (directEntry) return `BOOT-INF/classes/${classPath}`;

  directEntry = zip.getEntry(`WEB-INF/classes/${classPath}`);
  if (directEntry) return `WEB-INF/classes/${classPath}`;

  directEntry = zip.getEntry(`classes/${classPath}`);
  if (directEntry) return `classes/${classPath}`;

  const entries = zip.getEntries();
  for (const entry of entries) {
    const ep = entry.entryName;
    if (ep.endsWith(classPath) && !entry.isDirectory) {
      return ep;
    }
  }

  return null;
}

export function searchEntries(filePath: string, pattern: string, includePackages?: string): ZipEntry[] {
  const zip = openArchive(filePath);
  const entries = getEntriesFromZip(zip);
  const pkgFilter = includePackages ? includePackages.split(',').map(p => p.trim()) : null;

  return entries.filter(entry => {
    if (pkgFilter && entry.package) {
      if (!pkgFilter.some(pkg => entry.package!.startsWith(pkg))) return false;
    }
    if (pattern.includes('*') || pattern.includes('?')) {
      return matchFilter(pattern, entry.path);
    }
    try {
      return new RegExp(pattern, 'i').test(entry.path);
    } catch {
      return entry.path.toLowerCase().includes(pattern.toLowerCase());
    }
  });
}
