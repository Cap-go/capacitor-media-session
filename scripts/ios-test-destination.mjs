import { execSync } from 'node:child_process';

const raw = execSync('xcrun simctl list devices available -j', { encoding: 'utf8' });
const payload = JSON.parse(raw);

const runtimes = Object.keys(payload.devices ?? {}).sort().reverse();

for (const runtime of runtimes) {
  const device = (payload.devices[runtime] ?? []).find(
    (entry) => entry.isAvailable && typeof entry.name === 'string' && entry.name.startsWith('iPhone'),
  );
  if (!device) {
    continue;
  }
  const osMatch = runtime.match(/iOS-(\d+)-(\d+)/);
  const os = osMatch ? `${osMatch[1]}.${osMatch[2]}` : 'latest';
  process.stdout.write(`platform=iOS Simulator,name=${device.name},OS=${os}`);
  process.exit(0);
}

process.stderr.write('No available iPhone simulator found\n');
process.exit(1);