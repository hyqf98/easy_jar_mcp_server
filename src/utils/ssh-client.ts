import { Client, ConnectConfig } from 'ssh2';
import * as fs from 'fs';
import * as path from 'path';
import { SshServerConfig } from '../types/index.js';

const servers: Map<string, SshServerConfig> = new Map();

export function setSshConfig(config: SshServerConfig): void {
  servers.set(config.name, config);
}

export function getSshConfig(name: string): SshServerConfig | undefined {
  return servers.get(name);
}

export function listSshServers(): SshServerConfig[] {
  return Array.from(servers.values()).map(s => ({
    ...s,
    password: s.password ? '***' : undefined,
    privateKey: s.privateKey ? '***' : undefined,
    passphrase: s.passphrase ? '***' : undefined,
  }));
}

export function removeSshConfig(name: string): boolean {
  return servers.delete(name);
}

function buildConnectConfig(config: SshServerConfig): ConnectConfig {
  const sshConfig: ConnectConfig = {
    host: config.host,
    port: config.port,
    username: config.username,
    readyTimeout: 30000,
    keepaliveInterval: 10000,
  };

  if (config.privateKey) {
    let keyContent: string;
    if (fs.existsSync(config.privateKey)) {
      keyContent = fs.readFileSync(config.privateKey, 'utf-8');
    } else {
      keyContent = config.privateKey;
    }
    sshConfig.privateKey = keyContent;
    if (config.passphrase) {
      sshConfig.passphrase = config.passphrase;
    }
  } else if (config.password) {
    sshConfig.password = config.password;
  } else {
    throw new Error(`SSH 服务器 ${config.name} 未配置认证方式 (password 或 privateKey)`);
  }

  return sshConfig;
}

export function executeCommand(
  serverName: string,
  command: string,
  timeout: number = 60000,
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  const config = servers.get(serverName);
  if (!config) {
    throw new Error(`SSH 服务器未配置: ${serverName}`);
  }

  return new Promise((resolve, reject) => {
    const client = new Client();
    const sshConfig = buildConnectConfig(config);

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.end();
        reject(new Error(`SSH 命令执行超时 (${timeout}ms): ${command}`));
      }
    }, timeout);

    client.on('ready', () => {
      client.exec(command, (err, stream) => {
        if (err) {
          clearTimeout(timer);
          settled = true;
          client.end();
          reject(err);
          return;
        }

        stream.on('data', (data: Buffer) => {
          stdout += data.toString('utf-8');
        });

        stream.stderr.on('data', (data: Buffer) => {
          stderr += data.toString('utf-8');
        });

        stream.on('close', (exitCode: number | null) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve({ stdout, stderr, exitCode });
          }
          client.end();
        });
      });
    });

    client.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(new Error(`SSH 连接失败 (${config.host}:${config.port}): ${err.message}`));
      }
    });

    client.on('close', () => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(new Error('SSH 连接已关闭'));
      }
    });

    client.connect(sshConfig);
  });
}

export async function findRemoteJars(
  serverName: string,
  searchPath: string = '/',
  maxDepth: number = 5,
): Promise<string[]> {
  const command = `find -L ${escapeShellArg(searchPath)} -maxdepth ${maxDepth} \\( -name "*.jar" -o -name "*.war" -o -name "*.ear" \\) -type f 2>/dev/null | head -500`;
  const result = await executeCommand(serverName, command, 120000);
  return result.stdout.split('\n').filter(line => line.trim());
}

export async function listRemoteEntries(
  serverName: string,
  archivePath: string,
): Promise<string> {
  const jarCmd = await getRemoteJarCommand(serverName);
  if (jarCmd) {
    const command = `${jarCmd} tf ${escapeShellArg(archivePath)} 2>/dev/null | head -5000`;
    const result = await executeCommand(serverName, command, 60000);
    return result.stdout;
  }

  const command = `python3 -c "
import zipfile, sys
try:
    with zipfile.ZipFile('${archivePath.replace(/'/g, "\\'")}') as z:
        for info in z.infolist():
            print(f'{info.file_size}\\t{info.compress_size}\\t{\"D\" if info.is_dir() else \"F\"}\\t{info.filename}')
except Exception as e:
    print(f'ERROR: {e}', file=sys.stderr)
" 2>/dev/null | head -5000`;
  const result = await executeCommand(serverName, command, 60000);
  return result.stdout;
}

export async function readRemoteEntry(
  serverName: string,
  archivePath: string,
  entryPath: string,
): Promise<string> {
  const jarCmd = await getRemoteJarCommand(serverName);
  if (jarCmd) {
    const command = `${jarCmd} xf ${escapeShellArg(archivePath)} ${escapeShellArg(entryPath)} -d /tmp/easy-jar-$$ && cat "/tmp/easy-jar-$$/${entryPath.replace(/'/g, "\\'")}" && rm -rf "/tmp/easy-jar-$$"`;
    const result = await executeCommand(serverName, command, 60000);
    if (result.exitCode === 0) return result.stdout;
  }

  const command = `python3 -c "
import zipfile, base64, sys
try:
    with zipfile.ZipFile('${archivePath.replace(/'/g, "\\'")}') as z:
        data = z.read('${entryPath.replace(/'/g, "\\'")}')
        try:
            print(data.decode('utf-8'))
        except UnicodeDecodeError:
            print('[BINARY:' + str(len(data)) + ' bytes]')
            print(base64.b64encode(data).decode('ascii'))
except Exception as e:
    print(f'ERROR: {e}', file=sys.stderr)
    sys.exit(1)
"`;
  const result = await executeCommand(serverName, command, 60000);
  if (result.exitCode !== 0 && result.stderr) {
    throw new Error(`读取远程条目失败: ${result.stderr}`);
  }
  return result.stdout;
}

export async function decompileRemoteClass(
  serverName: string,
  archivePath: string,
  className: string,
): Promise<string> {
  const javapCheck = await executeCommand(serverName, 'which javap 2>/dev/null', 10000);
  if (javapCheck.exitCode === 0 && javapCheck.stdout.trim()) {
    const command = `javap -c -p -verbose -constants -cp ${escapeShellArg(archivePath)} ${escapeShellArg(className)} 2>&1`;
    const result = await executeCommand(serverName, command, 120000);
    return result.stdout;
  }

  const pythonCheck = await executeCommand(serverName, 'which python3 2>/dev/null', 10000);
  if (pythonCheck.exitCode === 0 && pythonCheck.stdout.trim()) {
    const classPath = className.replace(/\./g, '/') + '.class';
    return readRemoteEntry(serverName, archivePath, classPath);
  }

  throw new Error('远程服务器没有可用的反编译工具 (需要 javap 或 python3)');
}

async function getRemoteJarCommand(serverName: string): Promise<string | null> {
  try {
    const result = await executeCommand(serverName, 'which jar 2>/dev/null || which unzip 2>/dev/null', 10000);
    const cmd = result.stdout.trim();
    if (cmd.includes('/jar')) return 'jar';
    if (cmd.includes('/unzip')) return 'unzip';
    return null;
  } catch {
    return null;
  }
}

function escapeShellArg(arg: string): string {
  return `'${arg.replace(/'/g, "'\\''")}'`;
}
