export interface ZipEntry {
  path: string;
  name: string;
  directory: boolean;
  size: number;
  compressedSize: number;
  date: string;
  type: EntryType;
  package?: string;
}

export type EntryType =
  | 'class'
  | 'java'
  | 'xml'
  | 'properties'
  | 'yaml'
  | 'yml'
  | 'json'
  | 'text'
  | 'html'
  | 'css'
  | 'js'
  | 'image'
  | 'binary'
  | 'manifest'
  | 'unknown';

export interface DecompileResult {
  className: string;
  source: string;
  decompiler: 'cfr' | 'javap' | 'source';
  success: boolean;
  error?: string;
}

export interface ManifestInfo {
  mainClass?: string;
  classPath?: string;
  implementationTitle?: string;
  implementationVersion?: string;
  implementationVendor?: string;
  builtBy?: string;
  buildJdk?: string;
  createdAt?: string;
  springBootVersion?: string;
  startClass?: string;
  raw: Record<string, string>;
}

export interface PomProperties {
  groupId?: string;
  artifactId?: string;
  version?: string;
  packaging?: string;
}

export interface JarAnalysis {
  filePath: string;
  fileName: string;
  type: ArchiveType;
  size: number;
  manifest?: ManifestInfo;
  pomProperties?: PomProperties[];
  totalEntries: number;
  classCount: number;
  resourceCount: number;
  directoryCount: number;
  packages: string[];
  springBoot?: boolean;
  dependencies?: string[];
}

export type ArchiveType = 'jar' | 'war' | 'ear' | 'zip';

export interface DecompilerOptions {
  decompiler?: 'cfr' | 'javap';
  extraArgs?: string[];
}

export interface SshServerConfig {
  name: string;
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
}

export interface JavaEnvironment {
  javaAvailable: boolean;
  javapAvailable: boolean;
  cfrAvailable: boolean;
  javaVersion?: string;
  javaHome?: string;
}

export interface MavenDependency {
  groupId: string;
  artifactId: string;
  version: string;
  scope?: string;
  jarPath?: string;
}

export interface MavenProjectInfo {
  projectPath: string;
  pomPath?: string;
  groupId?: string;
  artifactId?: string;
  version?: string;
  packaging?: string;
  dependencies: MavenDependency[];
  localRepoPath: string;
}

export type DecompilerType = 'java' | 'frontend';

export interface DecompileTarget {
  type: DecompilerType;
  identifier: string;
  filePath?: string;
  projectPath?: string;
  jarPath?: string;
  extra?: Record<string, unknown>;
}

export interface IDecompiler {
  readonly type: DecompilerType;
  readonly supportedExtensions: string[];
  canHandle(target: DecompileTarget): boolean;
  decompile(target: DecompileTarget, options?: Record<string, unknown>): Promise<DecompileResult>;
}

export interface FrontendProjectInfo {
  projectPath: string;
  name?: string;
  version?: string;
  description?: string;
  framework?: string;
  totalPackages: number;
  dependencies: DependencyInfo[];
  devDependencies: DependencyInfo[];
}

export interface DependencyInfo {
  name: string;
  version: string;
  installed: boolean;
  path?: string;
}

export interface ModuleInfo {
  name: string;
  version?: string;
  description?: string;
  mainEntry?: string;
  moduleEntry?: string;
  typesEntry?: string;
  files: ModuleFileInfo[];
  hasSourceMap: boolean;
}

export interface ModuleFileInfo {
  path: string;
  name: string;
  size: number;
  type: 'js' | 'ts' | 'vue' | 'css' | 'json' | 'map' | 'dts' | 'other';
}

export interface SourceMapInfo {
  file?: string;
  sources?: string[];
  sourcesContent?: (string | null)[];
  version: number;
}
