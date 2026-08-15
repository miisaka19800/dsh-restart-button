/**
 * dsh-restart-button host entry: mounts the restart HTTP routes once the
 * profile composes the webServer service.
 *
 * The browser button POSTs /dsh-restart-button/restart; this route spawns a
 * hidden helper (lib/restart-helper.mjs) that force-kills this process and
 * relaunches DeepSeek Harness with the exact same command line that started
 * this process (node + argv, workspace preserved) — fully self-contained, no
 * launcher or external script required, works on Windows / macOS / Linux.
 * Same-origin POSTs only, mirroring the dsh-market plugin's route security.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const name = 'dsh-restart-button';

/** Identifies this host process; the browser reloads when this changes. */
const BOOT = `${process.pid}-${Date.now()}`;
const HELPER = fileURLToPath(new URL('./restart-helper.mjs', import.meta.url));

function sendJson(response, status, payload) {
    response.writeHead(status, {
        'cache-control': 'no-store',
        'content-type': 'application/json; charset=utf-8',
    });
    response.end(JSON.stringify(payload));
}

function sameOrigin(request) {
    const origin = request.headers.origin;
    const host = request.headers.host;
    if (origin === undefined || host === undefined)
        return false;
    try {
        return new URL(origin).host === host;
    }
    catch {
        return false;
    }
}

/**
 * The relaunch spec: replay the exact command line of this process so the
 * restarted host keeps the same workspace, port, profile and flags.
 */
function relaunchSpec() {
    return {
        file: process.execPath,
        args: [...process.execArgv, ...process.argv.slice(1)],
        cwd: process.cwd(),
    };
}

/**
 * Spawn the restart helper as a detached, hidden child. Detached means it is
 * independent of this process's lifetime: it survives whatever way this
 * process dies (taskkill, console close, job cleanup) and performs the
 * relaunch. `windowsHide` keeps it out of sight on Windows.
 */
function spawnRestartHelper(spec) {
    const helper = spawn(process.execPath, [
        HELPER,
        String(process.pid),
        JSON.stringify(spec),
    ], {
        stdio: process.platform === 'win32' ? 'ignore' : 'inherit',
        detached: true,
        windowsHide: true,
    });
    helper.unref();
}

export function apply(ctx, config) {
    ctx.inject(['webServer'], (hostCtx) => {
        const host = hostCtx;
        host.effect(() => {
            const disposers = [
                host.webServer.register({
                    kind: 'exact',
                    path: '/dsh-restart-button/ping',
                    handler: (request, response) => {
                        if (request.method !== 'GET') {
                            response.writeHead(405, { allow: 'GET' });
                            response.end();
                            return;
                        }
                        sendJson(response, 200, { ok: true, boot: BOOT });
                    },
                }),
                host.webServer.register({
                    kind: 'exact',
                    path: '/dsh-restart-button/restart',
                    handler: (request, response) => {
                        if (request.method !== 'POST') {
                            response.writeHead(405, { allow: 'POST' });
                            response.end();
                            return;
                        }
                        if (!sameOrigin(request)) {
                            sendJson(response, 403, { error: 'untrusted origin' });
                            return;
                        }
                        try {
                            spawnRestartHelper(relaunchSpec());
                            sendJson(response, 200, { ok: true, boot: BOOT });
                        }
                        catch (error) {
                            host.logger?.warn?.(`[dsh-restart-button] failed to schedule restart: ${error instanceof Error ? error.message : String(error)}`);
                            sendJson(response, 500, { error: 'failed to schedule restart' });
                        }
                    },
                }),
            ];
            return () => {
                for (const dispose of disposers)
                    dispose();
            };
        }, 'dsh-restart-button: http routes');
    });
}
