/**
 * Restart helper for dsh-restart-button — fully self-contained and
 * cross-platform (Windows / macOS / Linux).
 *
 * Spawned by the server with `detached: true` so it survives however the
 * server dies (a detached child is independent of its parent's lifetime). It
 * waits for the HTTP 200 to flush, kills the server process, relaunches
 * DeepSeek Harness with the exact command line the server was started with,
 * then exits once the new host answers on its port.
 *
 * Usage: node restart-helper.mjs <serverPid> <relaunchSpecJson>
 */
import { spawn, spawnSync } from 'node:child_process';

const [pid, specJson] = process.argv.slice(2);
const spec = JSON.parse(specJson);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Give the browser time to receive the 200 response before the server dies.
await sleep(1600);

// Kill the dsh web process itself (not its tree): the helper is detached and
// independent, so it survives. Killing only the server frees the listening
// port; any transient children simply orphan.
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

// Relaunch with the same command line and workspace.
// Windows: spawn WITHOUT detached so the child (a console app) gets its own
// visible console window — the helper itself is console-less, so the child
// cannot attach to a parent console and Windows gives it a new one. This keeps
// the familiar "black window, close it to stop the service" behavior, and —
// critically — every subprocess the server later spawns (pnpm, cmd, ...) can
// attach to that console instead of popping its own window.
// POSIX: detached keeps it a proper daemon session.
const child = spawn(spec.file, spec.args, {
    cwd: spec.cwd,
    detached: process.platform !== 'win32',
    stdio: process.platform === 'win32' ? 'ignore' : 'inherit',
});

// Stay alive until the new host exits: on Windows the child is deliberately
// not detached, so the helper must not go away while it is still starting.
child.on('exit', () => process.exit(0));

// Poll the new host until it answers (then the helper's own exit is harmless —
// the child is fully up), with a hard timeout so the helper never lingers.
const port = portOfSpec(spec);
if (port !== null) {
    for (let i = 0; i < 60; i++) {
        await sleep(1000);
        try {
            const response = await fetch(`http://127.0.0.1:${port}/dsh-restart-button/ping`, { signal: AbortSignal.timeout(1500) });
            if (response.ok)
                break;
        }
        catch { /* not up yet */ }
    }
}
// Safety net: never linger forever even if the host never answers.
setTimeout(() => process.exit(0), 5 * 60 * 1000).unref();

/** Extract the port from the relaunch argv (`web --port N`), if present. */
function portOfSpec(spec) {
    const args = spec.args ?? [];
    for (let i = 0; i < args.length - 1; i++) {
        if (String(args[i]) === '--port') {
            const port = Number(args[i + 1]);
            if (Number.isInteger(port) && port > 0 && port < 65536)
                return port;
        }
    }
    return null;
}
