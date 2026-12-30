import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, readdir, copyFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function verifyResource(bytes, asset) {
  if ((asset.size !== undefined && bytes.length !== asset.size) || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new Error('Speech resource integrity check failed');
}
async function download(asset, file, limit = 64 * 1024 * 1024) {
  try { verifyResource(await readFile(file), asset); return; } catch { /* verify again after fetching */ }
  const response = await fetch(asset.url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`Speech resource download failed (${response.status})`);
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > Math.min(asset.size ?? 45 * 1024 * 1024, limit)) throw new Error('Speech resource exceeds download limit');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks); verifyResource(bytes, asset); await writeFile(file, bytes);
}
export async function prepareVoiceResources() {
  const lock = JSON.parse(await readFile(join(root, 'voice-resources.lock.json'), 'utf8'));
  const dest = join(root, 'resources', 'voice'); const cache = join(root, '.tmp', 'voice-download');
  await mkdir(dest, { recursive: true }); await mkdir(cache, { recursive: true });
  for (const asset of lock.downloads) await download(asset, join(cache, asset.name));
  // Keep the optional model out of the installer. Only the Windows comparison
  // needs a separate copy, stored outside the Tauri resources directory.
  if (process.env.GITHUB_ACTIONS === 'true' && lock.engine) {
    const extra = JSON.parse(await readFile(join(root, 'voice-precision.json'), 'utf8'));
    await download(extra, join(cache, extra.name), 192 * 1024 * 1024);
    if (process.platform === 'win32' && process.arch === 'x64') {
      // Generate known speech for regression checks only. Nothing from this
      // directory is copied to the app. Never use a user's microphone.
      const name = 'espeakng_loader-0.2.4-py3-none-win_amd64.whl';
      const sha256 = '41f1e08ac9deda2efd1ea9de0b81dab9f5ae3c4b24284f76533d0a7b1dd7abd7';
      const url = 'https://files.pythonhosted.org/packages/9d/ed/a3d872fbad4f3a3f3db0e8c31768ab14e77cd77306de16b8b20b1e1df7ea/' + name;
      await download({name, sha256, url}, join(cache, name));
      execFileSync('python', ['-I', join(root, 'tests/fixtures/speech/commands.py'), cache], { windowsHide: true, timeout: 60000 });
    }
  }
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  // CI can inherit PowerShell 7 modules; load Archive from the invoked host.
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Archive/Microsoft.PowerShell.Archive.psd1') -Force; Expand-Archive -LiteralPath ${quote(join(cache, 'whisper.zip'))} -DestinationPath ${quote(join(cache, 'extracted'))} -Force`], { windowsHide: true, stdio: 'pipe' });
  const extracted = await readdir(join(cache, 'extracted'), { recursive: true });
  const binaries = extracted.filter(name => /(^|[\\/])(whisper-cli\.exe|whisper\.dll|ggml(?:-base|-cpu-[a-z0-9]+)?\.dll)$/.test(name));
  for (const name of binaries) await copyFile(join(cache, 'extracted', name), join(dest, name.split(/[\\/]/).pop()));
  for (const asset of lock.downloads.filter(asset => asset.name !== 'whisper.zip')) await copyFile(join(cache, asset.name), join(dest, asset.name));
  await writeFile(join(dest, 'VOICE-LICENSES.txt'), (await readFile(join(root, 'VOICE-LICENSES.txt'), 'utf8')).replaceAll('\r\n', '\n'));
  const files = [];
  for (const name of (await readdir(dest)).sort()) {
    if (!(await stat(join(dest, name))).isFile()) throw new Error('Unexpected speech resource');
    const bytes = await readFile(join(dest, name));
    const file = { name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    if (lock.files.length) {
      const pinned = lock.files.find(item => item.name === name);
      if (!pinned) throw new Error('Unexpected speech resource');
      verifyResource(bytes, pinned);
    }
    files.push(file);
  }
  if (lock.files.length && files.length !== lock.files.length) throw new Error(`Missing speech resource: ${lock.files.filter(item => !files.some(file => file.name === item.name)).map(item => item.name).join(', ')}`);
  return files;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await prepareVoiceResources(), null, 2));
