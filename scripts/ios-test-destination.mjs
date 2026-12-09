import { execSync } from 'node:child_process';

const raw = execSync('xcrun simctl list devices available -j', { encoding: 'utf8' });
const payload = JSON.parse(raw);

const runtimes = Object.keys(payload.devices ?? {}).sort().reverse();

for (const runtime of runtimes) {
  if (!runtime.includes('iOS')) {
    continue;
  }
  const device = (payload.devices[runtime] ?? []).find(
    (entry) => entry.isAvailable && typeof entry.udid === 'string' && entry.udid.length > 0,
  );
  if (!device) {
    continue;
  }
  process.stdout.write(`platform=iOS Simulator,id=${device.udid}`);
  process.exit(0);
}

process.stderr.write('No available iOS simulator found\n');
process.exit(1);