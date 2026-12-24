import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const deadline = { timeout: 600_000, killSignal: 'SIGKILL' };
const scheme = 'CapgoCapacitorMediaSession';

export function createSimctl(execute = execFileSync) {
  return (...args) => execute('xcrun', ['simctl', ...args], { ...deadline, encoding: 'utf8' }).trim();
}

function compareVersions(left, right) {
  const normalize = (version) => version.replace(/(\.0)+$/, '');
  return normalize(left).localeCompare(normalize(right), 'en', { numeric: true });
}

const temporaryPrefix = 'MediaSession Tests (temporary) ';

export async function withIosTestDestination(use, run = createSimctl()) {
  const { devices = {} } = JSON.parse(run('list', 'devices', 'available', '-j'));
  for (const key of Object.keys(devices).sort().reverse()) {
    if (!key.includes('iOS')) continue;
    const device = devices[key].find(
      (entry) =>
        !entry.name?.startsWith(temporaryPrefix) && entry.isAvailable && typeof entry.udid === 'string' && entry.udid,
    );
    if (device) return use(`platform=iOS Simulator,id=${device.udid}`);
  }

  const { runtimes = [], devicetypes = [] } = JSON.parse(run('list', '-j'));
  const runtime = runtimes
    .filter((entry) => entry.isAvailable && entry.identifier.includes('.iOS-'))
    .sort((a, b) => compareVersions(b.version, a.version))[0];
  if (!runtime) throw new Error('No available iOS simulator runtime. Install one in Xcode.');

  const phone = (runtime.supportedDeviceTypes ?? devicetypes).find(
    (type) =>
      type.identifier.includes('.iPhone-') &&
      type.isAvailable !== false &&
      (!type.minRuntimeVersionString || compareVersions(type.minRuntimeVersionString, runtime.version) <= 0) &&
      (!type.maxRuntimeVersionString || compareVersions(type.maxRuntimeVersionString, runtime.version) >= 0),
  );
  if (!phone) throw new Error(`No compatible iPhone device type for iOS ${runtime.version}.`);

  const udid = run('create', temporaryPrefix + process.pid, phone.identifier, runtime.identifier).trim();
  if (!udid) throw new Error('simctl create returned no simulator UDID.');
  let booted = false;
  try {
    run('boot', udid);
    booted = true;
    return await use(`platform=iOS Simulator,id=${udid}`);
  } finally {
    try {
      if (booted) run('shutdown', udid);
    } finally {
      run('delete', udid);
    }
  }
}

export function runTests(destination, interruption, launch = spawn) {
  console.log(destination);
  return new Promise((resolve, reject) => {
    const child = launch(
      'xcodebuild',
      ['test', '-scheme', scheme, '-destination', destination, '-parallel-testing-enabled', 'NO'],
      { ...deadline, stdio: 'inherit' },
    );
    const stop = () => child.kill('SIGTERM');
    interruption.addEventListener('abort', stop);
    child.once('error', reject);
    child.once('close', (code, signal) => {
      interruption.removeEventListener('abort', stop);
      if (code === 0) resolve();
      else reject(new Error(`xcodebuild test failed (${signal ?? code})`));
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  execFileSync('xcodebuild', ['-scheme', scheme, '-destination', 'generic/platform=iOS', 'build'], {
    ...deadline,
    stdio: 'inherit',
  });
  const interruption = new AbortController();
  const stop = () => interruption.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    await withIosTestDestination((destination) => runTests(destination, interruption.signal));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
