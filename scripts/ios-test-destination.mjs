import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function simctl(...args) {
  return execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' }).trim();
}

function compareVersions(left, right) {
  const normalize = (version) => version.replace(/(\.0)+$/, '');
  return normalize(left).localeCompare(normalize(right), 'en', { numeric: true });
}

export function iosTestDestination(run = simctl) {
  const { devices = {} } = JSON.parse(run('list', 'devices', 'available', '-j'));
  for (const key of Object.keys(devices).sort().reverse()) {
    if (!key.includes('iOS')) continue;
    const device = devices[key].find((entry) => entry.isAvailable && typeof entry.udid === 'string' && entry.udid);
    if (device) return `platform=iOS Simulator,id=${device.udid}`;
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

  const udid = run('create', 'MediaSession Tests', phone.identifier, runtime.identifier).trim();
  if (!udid) throw new Error('simctl create returned no simulator UDID.');
  run('boot', udid);
  return `platform=iOS Simulator,id=${udid}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(iosTestDestination());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
