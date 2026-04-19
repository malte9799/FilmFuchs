import UI from './UI.js';
import net from 'net';
import { execSync, spawnSync } from 'child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default class TorService {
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
      const socket = net.connect(TorService.port, TorService.host);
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
    UI.print('\n', UI.DIM, 'Checking Tor Service…');

    if (await TorService.isRunning()) {
      UI.clearLine();
      UI.println('  ', UI.GREEN, '✓ Tor Service is running.');
      return;
    }

    UI.clearLine();
    UI.println(
      `  ${UI.RED}[!] Tor is not responding on${UI.R} ` +
        `${UI.BRIGHT}${TorService.host}:${TorService.port}.`
    );

    const platform = process.platform;
    const installed = TorService.isInstalled();

    let label = '';
    let cmd = '';

    switch (platform) {
      case 'darwin':
        label = installed ? 'Start Tor' : 'Install and start Tor';
        cmd = installed
          ? 'brew services start tor'
          : 'brew install tor && brew services start tor';
        break;

      case 'linux':
        label = installed ? 'Start Tor' : 'Install and start Tor';
        cmd = installed
          ? 'sudo service tor start'
          : 'sudo apt install tor && sudo service tor start';
        break;

      case 'win32':
        UI.println(`  ${UI.YELLOW}Windows detected.`);
        UI.println(
          `  1. Open the ${UI.SECONDARY}Tor Browser${UI.R} or start the ` +
            `${UI.SECONDARY}Tor Expert Bundle${UI.R}.`
        );
        UI.println(`  2. Keep it running in the background.`);
        UI.println(`  ${UI.BRIGHT}Press ENTER once you have started Tor…`);
        await TorService.#waitForEnter();
        break;

      default:
        UI.println(`  ${UI.RED}Unsupported platform: ${platform}`);
        process.exit(1);
    }

    if (cmd) {
      UI.println(
        `  ${UI.BRIGHT}${label}${UI.R} ` +
          `${UI.DIM}press ENTER to run:${UI.R} ${UI.SECONDARY}${cmd}`
      );
      UI.moveUp(1);
      await TorService.#waitForEnter();

      try {
        execSync(cmd, { stdio: 'ignore' });
      } catch {
        UI.println(`  ${UI.RED}Error running: ${cmd}`);
        process.exit(1);
      }
    }

    UI.print(`  ${UI.DIM}Waiting for Tor`);

    for (let i = 0; i < 30; i++) {
      UI.print('.');
      if (await TorService.isRunning()) {
        UI.clearLine();
        UI.println(`  ${UI.GREEN}✓ Ready!`);
        return;
      }
      await sleep(1_000);
    }

    UI.clearLine();
    UI.println(
      `\n  ${UI.RED}Failed to connect after 30 s. Check your Tor configuration.`
    );
    process.exit(1);
  }

  static #waitForEnter() {
    return new Promise((resolve) => {
      process.stdin.resume();
      process.stdin.once('data', () => {
        process.stdin.pause();
        resolve();
      });
    });
  }
}