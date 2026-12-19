// Package the same small NSIS installer used by the signed update feed.
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const { hashFile } = require('./update-trust.cjs');
const { version } = require('../package.json');

const root = path.join(__dirname, '..');
const target = path.join(root, 'src-tauri', 'target', 'release');
const installer = path.join(target, 'bundle', 'nsis', `Still Notes_${version}_x64-setup.exe`);
const setupName = `Still-Notes-${version}-Windows.exe`;
const output = path.join(target, 'bundle', 'windows');
const sha256 = async file => (await hashFile(file, 'sha256', 'hex')).toUpperCase();

async function build() {
  const installerHash = await sha256(installer);
  // Tauri stamps its NSIS marker into the bundled executable and restores the
  // unmarked portable file afterward. Verify what setup will actually install.
  const sevenZip = path.join(process.env.ProgramFiles, '7-Zip', '7z.exe');
  const payload = execFileSync(existsSync(sevenZip) ? sevenZip : '7z.exe',
    ['e', '-so', installer, 'Still Notes.exe'], {maxBuffer: 64 * 1024 * 1024, windowsHide: true});
  if (payload.toString('ascii', 0, 2) !== 'MZ') throw Error('Still Notes is missing from the NSIS installer.');
  const appHash = createHash('sha256').update(payload).digest('hex').toUpperCase();
  const publish = path.join(target, 'setup-publish');
  execFileSync('dotnet', ['publish', 'packaging/setup/StillNotesSetup.csproj', '-c', 'Release',
    '-r', 'win-x64', '-o', publish, `-p:Version=${version}`, `-p:Installer=${installer}`,
    `-p:InstallerHash=${installerHash}`, `-p:AppHash=${appHash}`], { cwd: root, stdio: 'inherit' });
  const files = await fs.readdir(publish);
  if (files.length !== 1 || files[0] !== 'StillNotesSetup.exe')
    throw Error('Expected a single self-contained Windows setup executable.');
  await fs.mkdir(output, {recursive: true});
  const setup = path.join(output, setupName);
  await fs.copyFile(path.join(publish, files[0]), setup);
  await fs.writeFile(setup + '.json', JSON.stringify({installerHash, setupHash: await sha256(setup)}));
  console.log('Built', setup);
}

if (require.main === module) build().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { installer, setupName, setup: path.join(output, setupName), sha256 };
