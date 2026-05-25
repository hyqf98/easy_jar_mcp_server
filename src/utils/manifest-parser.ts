import { ManifestInfo, PomProperties } from '../types/index.js';

export function parseManifest(content: string): ManifestInfo {
  const raw: Record<string, string> = {};
  const lines = content.replace(/\r\n/g, '\n').split('\n');

  let currentKey = '';
  let currentValue = '';

  for (const line of lines) {
    if (line.startsWith(' ') && currentKey) {
      currentValue += line.substring(1);
    } else {
      if (currentKey) {
        raw[currentKey] = currentValue.trim();
      }
      const colonIdx = line.indexOf(': ');
      if (colonIdx > 0) {
        currentKey = line.substring(0, colonIdx).trim();
        currentValue = line.substring(colonIdx + 2);
      } else {
        currentKey = '';
        currentValue = '';
      }
    }
  }
  if (currentKey) {
    raw[currentKey] = currentValue.trim();
  }

  return {
    mainClass: raw['Main-Class'],
    classPath: raw['Class-Path'],
    implementationTitle: raw['Implementation-Title'],
    implementationVersion: raw['Implementation-Version'],
    implementationVendor: raw['Implementation-Vendor'],
    builtBy: raw['Built-By'],
    buildJdk: raw['Build-Jdk'],
    createdAt: raw['Created-By'],
    springBootVersion: raw['Spring-Boot-Version'] || raw['Spring-Boot-Lib'] ? raw['Spring-Boot-Version'] : undefined,
    startClass: raw['Start-Class'],
    raw,
  };
}

export function parsePomProperties(content: string): PomProperties {
  const props: PomProperties = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const eqIdx = trimmed.indexOf('=');
    const key = trimmed.substring(0, eqIdx).trim();
    const value = trimmed.substring(eqIdx + 1).trim();
    switch (key) {
      case 'groupId': props.groupId = value; break;
      case 'artifactId': props.artifactId = value; break;
      case 'version': props.version = value; break;
      case 'packaging': props.packaging = value; break;
    }
  }
  return props;
}

export function parsePomXml(content: string): { groupId?: string; artifactId?: string; version?: string; packaging?: string } {
  const result: { groupId?: string; artifactId?: string; version?: string; packaging?: string } = {};

  const parentMatch = content.match(/<parent>([\s\S]*?)<\/parent>/);
  const parentBlock = parentMatch ? parentMatch[1] : '';

  const extractTag = (tag: string, block: string): string | undefined => {
    const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
    return m ? m[1].trim() : undefined;
  };

  const mainBlock = content.replace(/<parent>[\s\S]*?<\/parent>/, '');

  result.groupId = extractTag('groupId', mainBlock) || extractTag('groupId', parentBlock);
  result.artifactId = extractTag('artifactId', mainBlock);
  result.version = extractTag('version', mainBlock) || extractTag('version', parentBlock);
  result.packaging = extractTag('packaging', mainBlock);

  return result;
}
