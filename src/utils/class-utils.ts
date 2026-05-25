import path from 'path';
import fs from 'fs';
import { EntryType } from '../types/index.js';

const EXTENSION_TYPE_MAP: Record<string, EntryType> = {
  '.class': 'class',
  '.java': 'java',
  '.xml': 'xml',
  '.properties': 'properties',
  '.yaml': 'yaml',
  '.yml': 'yml',
  '.json': 'json',
  '.txt': 'text',
  '.md': 'text',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.js': 'js',
  '.ts': 'js',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.svg': 'image',
  '.ico': 'image',
  '.mf': 'manifest',
};

export function getEntryType(entryPath: string): EntryType {
  const ext = path.extname(entryPath).toLowerCase();
  if (entryPath.endsWith('META-INF/MANIFEST.MF')) return 'manifest';
  return EXTENSION_TYPE_MAP[ext] || 'unknown';
}

export function isClassFile(entryPath: string): boolean {
  return entryPath.endsWith('.class');
}

export function classNameToPath(className: string): string {
  return className.replace(/\./g, '/') + '.class';
}

export function pathToClassName(entryPath: string): string {
  return entryPath.replace(/\.class$/, '').replace(/\//g, '.');
}

export function getPackage(entryPath: string): string {
  const dir = path.dirname(entryPath);
  return dir === '.' ? '' : dir.replace(/\//g, '.');
}

export function matchGlob(pattern: string, testPath: string): boolean {
  const regexStr = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '{{GLOBSTAR}}')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/{{GLOBSTAR}}/g, '.*');
  const regex = new RegExp(`^${regexStr}$`, 'i');
  return regex.test(testPath);
}

export function matchFilter(filter: string | undefined, entryPath: string): boolean {
  if (!filter) return true;
  const patterns = filter.split(',').map(p => p.trim()).filter(Boolean);
  if (patterns.length === 0) return true;
  return patterns.some(pattern => {
    if (pattern.startsWith('regex:')) {
      try {
        return new RegExp(pattern.slice(6)).test(entryPath);
      } catch {
        return false;
      }
    }
    if (pattern.includes('*') || pattern.includes('?')) {
      return matchGlob(pattern, entryPath);
    }
    return entryPath.toLowerCase().includes(pattern.toLowerCase());
  });
}

export function getArchiveType(filePath: string): 'jar' | 'war' | 'ear' | 'zip' {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.jar': return 'jar';
    case '.war': return 'war';
    case '.ear': return 'ear';
    default: return 'zip';
  }
}

export function isJdkClass(className: string): boolean {
  const jdkPrefixes = [
    'java.', 'javax.', 'sun.', 'com.sun.', 'jdk.', 'org.w3c.', 'org.xml.',
    'org.ietf.jgss.', 'org.omg.', 'sunw.', 'sun.misc.', 'sun.reflect.',
    'java.base/', 'java.logging/', 'java.sql/', 'java.naming/',
  ];
  return jdkPrefixes.some(prefix => className.startsWith(prefix));
}

export function resolveMavenLocalJar(
  groupId: string,
  artifactId: string,
  version: string,
  localRepo?: string,
): string {
  const repo = localRepo || getDefaultMavenLocalRepo();
  const groupPath = groupId.replace(/\./g, '/');
  return path.join(repo, groupPath, artifactId, version, `${artifactId}-${version}.jar`);
}

export function getDefaultMavenLocalRepo(): string {
  return path.join(process.env.HOME || process.env.USERPROFILE || '~', '.m2', 'repository');
}

export function findJmod(className: string, javaHome?: string): string | null {
  const jh = javaHome || process.env.JAVA_HOME;
  if (!jh) return null;

  const moduleName = getJdkModuleName(className);
  if (!moduleName) return null;

  const jmodPath = path.join(jh, 'jmods', `${moduleName}.jmod`);
  try {
    fs.accessSync(jmodPath);
    return jmodPath;
  } catch {
    return null;
  }
}

export function getJdkModuleName(className: string): string | null {
  const moduleMap: [string, string][] = [
    ['java.util.concurrent.', 'java.base'],
    ['java.util.', 'java.base'],
    ['java.lang.', 'java.base'],
    ['java.io.', 'java.base'],
    ['java.net.', 'java.base'],
    ['java.nio.', 'java.base'],
    ['java.math.', 'java.base'],
    ['java.time.', 'java.base'],
    ['java.text.', 'java.base'],
    ['java.security.', 'java.base'],
    ['java.lang.reflect.', 'java.base'],
    ['java.util.function.', 'java.base'],
    ['java.util.stream.', 'java.base'],
    ['javax.sql.', 'java.sql'],
    ['java.sql.', 'java.sql'],
    ['javax.naming.', 'java.naming'],
    ['javax.crypto.', 'java.base'],
    ['javax.net.', 'java.base'],
    ['javax.security.', 'java.base'],
    ['javax.xml.', 'java.xml'],
    ['org.w3c.', 'java.xml'],
    ['org.xml.', 'java.xml'],
    ['javax.management.', 'java.management'],
    ['javax.annotation.', 'java.annotation'],
    ['java.awt.', 'java.desktop'],
    ['javax.swing.', 'java.desktop'],
    ['java.applet.', 'java.desktop'],
    ['javax.imageio.', 'java.desktop'],
    ['javax.print.', 'java.desktop'],
    ['java.rmi.', 'java.rmi'],
    ['javax.rmi.', 'java.rmi'],
    ['java.util.logging.', 'java.logging'],
    ['javax.script.', 'java.scripting'],
    ['javax.tools.', 'java.compiler'],
  ];

  for (const [prefix, module] of moduleMap) {
    if (className.startsWith(prefix)) return module;
  }
  return 'java.base';
}

export function isSupportedArchive(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ['.jar', '.zip', '.war', '.ear', '.jmod'].includes(ext);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
