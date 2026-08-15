/**
 * Restart helper for dsh-restart-button — fully self-contained and
 * cross-platform (Windows / macOS / Linux).
 *
 * Spawned hidden by the server as a plain child. It waits for the HTTP 200 to
 * flush to the browser, kills the server process (a plain kill, so this helper
 * — a child of the server — survives and orphans), then relaunches DeepSeek
 * Harness with the exact command line the server was started with.
 *
 * Usage: node restart-helper.mjs <serverPid> <relaunchSpecJson>
 */
import { spawn, spawnSync } from 'node:child_process';

const [pid, specJson] = process.argv.slice(2);
const spec = JSON.parse(specJson);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Give the browser time to receive the 200 response before the server dies.
await sleep(600);

// Kill the dsh web process itself (not its tree): the helper is a child of
// that process, so a tree kill would take it down too. Killing only the server
// frees the listening port; any transient children simply orphan.
if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/f'], { stdio: 'ignore' });
}
else {
    try {
        process.kill(Number(pid), 'SIGTERM');
        // Graceful window, then force-kill if it is still alive.
        await sleep(1200);
        try {
            process.kill(Number(pid), 0);
            process.kill(Number(pid), 'SIGKILL');
        }
        catch { /* already gone */ }
    }
    catch { /* already gone */ }
}

// Let the listening port free up.
await sleep(400);

// Relaunch with the same command line and workspace. `detached` makes the new
// host independent of this helper; on Windows it gets its own console window
// (close it to stop the service), on POSIX it runs as its own session.
const child = spawn(spec.file, spec.args, {
    cwd: spec.cwd,
    detached: true,
    stdio: process.platform === 'win32' ? 'ignore' : 'inherit',
});
child.unref();

process.exit(0);
