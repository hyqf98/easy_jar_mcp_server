import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { registerCleanupOnExit } from './utils/temp-manager.js';
import * as jarReader from './utils/jar-reader.js';
import * as decompiler from './utils/decompiler.js';
import * as sshClient from './utils/ssh-client.js';
import { getArchiveType, isSupportedArchive, formatFileSize, pathToClassName } from './utils/class-utils.js';
import { parseManifest } from './utils/manifest-parser.js';
import { frontendDecompiler } from './utils/decompilers/frontend-decompiler.js';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const server = new McpServer({
  name: 'easy_jar_mcp_server',
  version: '1.0.0',
});

server.tool('check_environment', '检查当前 Java 反编译环境是否可用（Java、javap、CFR）', {}, async () => {
  const env = decompiler.checkJavaEnvironment();
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        java: env.javaAvailable ? `✅ 可用 (${env.javaVersion || '未知版本'})` : '❌ 不可用',
        javap: env.javapAvailable ? '✅ 可用' : '❌ 不可用',
        cfr: env.cfrAvailable ? '✅ 可用' : '❌ 不可用',
        javaHome: env.javaHome || '未设置',
        建议: !env.javaAvailable ? '请安装 JDK 并设置 JAVA_HOME' : !env.cfrAvailable ? 'Java 可用但 CFR 未下载，请运行 npm run prebuild' : '环境正常',
      }, null, 2),
    }],
  };
});

server.tool('list_entries', '列出 JAR/ZIP/WAR/EAR 归档文件中的所有条目', {
  filePath: z.string().describe('归档文件路径（支持 .jar/.zip/.war/.ear）'),
  filter: z.string().optional().describe('过滤条件，支持通配符(*,?)、逗号分隔多个条件、regex:前缀正则'),
  type: z.enum(['class', 'java', 'xml', 'properties', 'yaml', 'json', 'text', 'manifest', 'image', 'binary']).optional().describe('按文件类型过滤'),
}, async ({ filePath, filter, type }) => {
  const entries = jarReader.listEntries(filePath, { filter, type });
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        total: entries.length,
        filePath: path.resolve(filePath),
        entries: entries.slice(0, 2000).map(e => ({
          path: e.path,
          type: e.type,
          size: e.size,
          package: e.package,
        })),
        ...(entries.length > 2000 ? { truncated: true, showing: 2000 } : {}),
      }, null, 2),
    }],
  };
});

server.tool('read_entry', '读取归档文件中指定条目的内容（文本文件直接返回，二进制文件返回提示）', {
  filePath: z.string().describe('归档文件路径'),
  entryPath: z.string().describe('要读取的条目路径（如 META-INF/MANIFEST.MF）'),
  encoding: z.string().optional().describe('文本编码（默认 utf-8）'),
}, async ({ filePath, entryPath, encoding }) => {
  const content = jarReader.readEntry(filePath, entryPath, encoding);
  return {
    content: [{ type: 'text' as const, text: content }],
  };
});

server.tool('read_manifest', '读取 JAR 文件的 MANIFEST.MF 和 pom.properties 信息', {
  filePath: z.string().describe('JAR/WAR/EAR 文件路径'),
}, async ({ filePath }) => {
  const analysis = jarReader.analyzeArchive(filePath);
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        manifest: analysis.manifest || '未找到 MANIFEST.MF',
        pomProperties: analysis.pomProperties || [],
        springBoot: analysis.springBoot,
      }, null, 2),
    }],
  };
});

server.tool('search_entries', '在归档文件中搜索条目（支持正则和通配符）', {
  filePath: z.string().describe('归档文件路径'),
  pattern: z.string().describe('搜索模式（正则表达式或通配符）'),
  includePackages: z.string().optional().describe('限制搜索的包路径（逗号分隔，如 java.util,java.lang）'),
}, async ({ filePath, pattern, includePackages }) => {
  const results = jarReader.searchEntries(filePath, pattern, includePackages);
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        total: results.length,
        entries: results.slice(0, 1000).map(e => ({
          path: e.path,
          type: e.type,
          size: e.size,
          package: e.package,
        })),
      }, null, 2),
    }],
  };
});

server.tool('analyze_jar', '分析 JAR/WAR/EAR 归档文件的结构、依赖和元数据', {
  filePath: z.string().describe('归档文件路径'),
}, async ({ filePath }) => {
  const analysis = jarReader.analyzeArchive(filePath);
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify(analysis, null, 2),
    }],
  };
});

server.tool('extract_entry', '从归档文件中提取指定条目到本地磁盘', {
  filePath: z.string().describe('归档文件路径'),
  entryPath: z.string().describe('要提取的条目路径'),
  outputPath: z.string().optional().describe('输出文件路径（不指定则使用临时目录）'),
}, async ({ filePath, entryPath, outputPath }) => {
  const output = outputPath || path.join(os.tmpdir(), `easy-jar-extract-${Date.now()}`, path.basename(entryPath));
  const result = jarReader.extractEntry(filePath, entryPath, output);
  return {
    content: [{ type: 'text' as const, text: `已提取到: ${result}` }],
  };
});

server.tool('decompile_class', '反编译 Java class 文件，支持 JAR 内类、JDK 内置类、Maven 项目类', {
  className: z.string().describe('全限定类名（如 java.util.concurrent.ForkJoinPool）'),
  jarPath: z.string().optional().describe('JAR 文件路径（反编译 JAR 内的类时指定）'),
  projectPath: z.string().optional().describe('Maven 项目路径（从 target/classes 或依赖中查找类）'),
  decompiler: z.enum(['cfr', 'javap']).optional().describe('反编译器选择（默认 cfr，不可用时回退 javap）'),
}, async ({ className, jarPath, projectPath, decompiler: decompilerType }) => {
  const result = await decompiler.decompileClass(className, {
    jarPath,
    projectPath,
    decompiler: decompilerType as 'cfr' | 'javap' | undefined,
  });

  if (!result.success) {
    return {
      content: [{
        type: 'text' as const,
        text: `反编译失败: ${result.error}\n\n类: ${className}\n反编译器: ${result.decompiler}`,
      }],
      isError: true,
    };
  }

  return {
    content: [{
      type: 'text' as const,
      text: `// 反编译: ${result.className}\n// 反编译器: ${result.decompiler}\n\n${result.source}`,
    }],
  };
});

server.tool('decompile_jar', '批量反编译整个 JAR 文件中的 class 文件', {
  filePath: z.string().describe('JAR 文件路径'),
  filter: z.string().optional().describe('过滤条件（只反编译匹配的 class）'),
  decompiler: z.enum(['cfr', 'javap']).optional().describe('反编译器选择'),
}, async ({ filePath, filter, decompiler: decompilerType }) => {
  const results = await decompiler.decompileJar(filePath, { filter, decompiler: decompilerType as 'cfr' | 'javap' | undefined });

  const successful = results.filter(r => r.success);
  const failed = results.filter(r => !r.success);

  let text = `批量反编译完成: 成功 ${successful.length}, 失败 ${failed.length}\n\n`;

  for (const result of successful.slice(0, 50)) {
    text += `=== ${result.className} (${result.decompiler}) ===\n`;
    text += result.source.substring(0, 5000);
    if (result.source.length > 5000) text += '\n... (已截断)';
    text += '\n\n';
  }

  if (failed.length > 0) {
    text += `\n失败的类:\n`;
    for (const f of failed.slice(0, 20)) {
      text += `  - ${f.className}: ${f.error}\n`;
    }
  }

  return {
    content: [{ type: 'text' as const, text }],
  };
});

server.tool('set_ssh_config', '配置 SSH 远程服务器连接信息', {
  name: z.string().describe('服务器名称（自定义标识）'),
  host: z.string().describe('服务器地址'),
  port: z.number().default(22).describe('SSH 端口（默认 22）'),
  username: z.string().describe('用户名'),
  password: z.string().optional().describe('密码认证'),
  privateKey: z.string().optional().describe('私钥文件路径或私钥内容'),
  passphrase: z.string().optional().describe('私钥密码'),
}, async ({ name, host, port, username, password, privateKey, passphrase }) => {
  if (!password && !privateKey) {
    return {
      content: [{ type: 'text' as const, text: '错误: 必须提供 password 或 privateKey' }],
      isError: true,
    };
  }

  sshClient.setSshConfig({ name, host, port, username, password, privateKey, passphrase });
  return {
    content: [{ type: 'text' as const, text: `SSH 服务器 "${name}" (${host}:${port}) 配置成功` }],
  };
});

server.tool('list_ssh_servers', '列出所有已配置的 SSH 服务器', {}, async () => {
  const servers = sshClient.listSshServers();
  return {
    content: [{
      type: 'text' as const,
      text: servers.length > 0
        ? JSON.stringify(servers.map(s => ({ name: s.name, host: s.host, port: s.port, username: s.username })), null, 2)
        : '暂无已配置的 SSH 服务器，请使用 set_ssh_config 添加',
    }],
  };
});

server.tool('ssh_find_jars', '通过 SSH 在远程服务器上查找 JAR/WAR/EAR 文件', {
  serverName: z.string().describe('SSH 服务器名称'),
  searchPath: z.string().default('/').describe('搜索起始路径'),
  maxDepth: z.number().default(5).describe('搜索最大深度'),
}, async ({ serverName, searchPath, maxDepth }) => {
  const jars = await sshClient.findRemoteJars(serverName, searchPath, maxDepth);
  return {
    content: [{
      type: 'text' as const,
      text: jars.length > 0
        ? `找到 ${jars.length} 个归档文件:\n${jars.join('\n')}`
        : `在 ${searchPath} 下未找到 JAR/WAR/EAR 文件`,
    }],
  };
});

server.tool('ssh_list_entries', '通过 SSH 列出远程服务器上 JAR 文件的条目', {
  serverName: z.string().describe('SSH 服务器名称'),
  archivePath: z.string().describe('远程服务器上的归档文件路径'),
}, async ({ serverName, archivePath }) => {
  const output = await sshClient.listRemoteEntries(serverName, archivePath);
  return {
    content: [{ type: 'text' as const, text: output || '归档文件为空或无法读取' }],
  };
});

server.tool('ssh_read_entry', '通过 SSH 读取远程服务器上归档文件中的条目内容', {
  serverName: z.string().describe('SSH 服务器名称'),
  archivePath: z.string().describe('远程归档文件路径'),
  entryPath: z.string().describe('要读取的条目路径'),
}, async ({ serverName, archivePath, entryPath }) => {
  const content = await sshClient.readRemoteEntry(serverName, archivePath, entryPath);
  return {
    content: [{ type: 'text' as const, text: content }],
  };
});

server.tool('ssh_decompile_class', '通过 SSH 反编译远程服务器上归档文件中的 Java 类', {
  serverName: z.string().describe('SSH 服务器名称'),
  archivePath: z.string().describe('远程归档文件路径'),
  className: z.string().describe('全限定类名'),
}, async ({ serverName, archivePath, className }) => {
  const result = await sshClient.decompileRemoteClass(serverName, archivePath, className);
  return {
    content: [{
      type: 'text' as const,
      text: `// 远程反编译: ${className}\n// 服务器: ${serverName}\n// 归档: ${archivePath}\n\n${result}`,
    }],
  };
});

export async function startServer(): Promise<void> {
  registerCleanupOnExit();

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

server.tool('analyze_frontend_project', '分析前端项目结构，列出所有依赖及安装状态，支持 Vue/React/Angular/Svelte 等', {
  projectPath: z.string().describe('前端项目根目录路径（包含 package.json）'),
}, async ({ projectPath }) => {
  const info = frontendDecompiler.analyzeFrontendProject(projectPath);
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify(info, null, 2),
    }],
  };
});

server.tool('read_module_source', '读取前端项目 node_modules 中模块的源码，支持 sourcemap 还原和 Vue SFC 解析', {
  projectPath: z.string().describe('前端项目根目录路径'),
  moduleName: z.string().describe('模块名称（如 vue、lodash、axios）'),
  filePath: z.string().optional().describe('模块内相对文件路径（不指定则读取入口文件）'),
}, async ({ projectPath, moduleName, filePath }) => {
  if (filePath) {
    const moduleDir = path.resolve(projectPath, 'node_modules', moduleName);
    if (!fs.existsSync(moduleDir)) {
      return {
        content: [{ type: 'text' as const, text: `模块 ${moduleName} 未安装` }],
        isError: true,
      };
    }
    const result = frontendDecompiler.readModuleFile(moduleDir, filePath);
    if (!result.success) {
      return {
        content: [{ type: 'text' as const, text: result.error || '读取失败' }],
        isError: true,
      };
    }
    return {
      content: [{ type: 'text' as const, text: result.source }],
    };
  }

  const result = await frontendDecompiler.decompile(
    { type: 'frontend', identifier: moduleName, projectPath },
    {},
  );

  if (!result.success) {
    return {
      content: [{ type: 'text' as const, text: result.error || '读取失败' }],
      isError: true,
    };
  }

  return {
    content: [{ type: 'text' as const, text: result.source }],
  };
});
