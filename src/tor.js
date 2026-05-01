import UI from './ui.js';
import net from 'net';
import { execSync, spawnSync } from 'child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default class tor {
    static port = 9050;
    static host = '127.0.0.1';

    /**
     * Probe the SOCKS port to see whether Tor is already listening.
     *
     * @param {number} [timeout=1000]
     * @returns {Promise<boolean>}
     */
    static async isRunning(timeout = 1_000) {
        return new Promise((resolve) => {
            const socket = net.connect(tor.port, tor.host);
            let settled = false;

            const finish = (value) => {
                if (settled) return;
                settled = true;
                socket.destroy();
                resolve(value);
            };

            socket.on('connect', () => finish(true));
            socket.on('error', () => finish(false));
            socket.setTimeout(timeout, () => finish(false));
        });
    }

    /**
     * Check whether the `tor` binary is available on PATH.
     *
     * @returns {boolean}
     */
    static isInstalled() {
        try {
            const cmd = process.platform === 'win32' ? 'where' : 'which';
            return spawnSync(cmd, ['tor'], { encoding: 'utf8' }).status === 0;
        } catch {
            return false;
        }
    }

    /**
     * Ensure Tor is running. Offers to install/start it when it isn't.
     */
    static async init() {
        UI.dim('\nChecking Tor Service…');

        if (await tor.isRunning()) {
            UI.clearLine();
            UI.green('  ✓ Tor Service is running.')();
            return;
        }

        UI.clearLine();
        UI.red('[!] Tor is not responding on ')._(tor.host)(tor.port);

        const platform = process.platform;
        const installed = tor.isInstalled();

        let label = '';
        let cmd = '';

        switch (platform) {
            case 'darwin':
                label = installed ? 'Start Tor' : 'Install and start Tor';
                cmd = installed ? 'brew services start tor' : 'brew install tor && brew services start tor';
                break;

            case 'linux':
                label = installed ? 'Start Tor' : 'Install and start Tor';
                cmd = installed ? 'sudo service tor start' : 'sudo apt install tor && sudo service tor start';
                break;

            case 'win32':
                UI.yellow(`  Windows detected.`)();
                UI('  1. Open the ').secondary('Tor Browser')._(' or start the ').secondary('Tor Expert Bundle.')();
                UI(`  2. Keep it running in the background.`)();
                UI(`  Press ENTER once you have started Tor…`)();
                await tor.#waitForEnter();
                break;

            default:
                UI.red(`  Unsupported platform: ${platform}`)();
                process.exit(1);
        }

        if (cmd) {
            UI(label).dim(' press ENTER to run:')._.secondary(cmd)();
            UI.cursor.up(1);
            await tor.#waitForEnter();

            try {
                execSync(cmd, { stdio: 'ignore' });
            } catch {
                UI.red(`  Error running: `)(cmd)();
                process.exit(1);
            }
        }

        UI.dim(`  Waiting for Tor`)();

        for (let i = 0; i < 30; i++) {
            UI('.')();
            if (await tor.isRunning()) {
                UI.clearLine();
                UI.green(`  ✓ Ready!`)();
                return;
            }
            await sleep(1_000);
        }

        UI.clearLine();
        UI().red(`  Failed to connect after 30 s. Check your Tor configuration.`);
        process.exit(1);
    }

    static #waitForEnter() {
        return new Promise((resolve) => {
            process.stdin.resume();
            process.stdin.once('data', () => {
                process.stdin.pause();
                resolve(true);
            });
        });
    }
}
