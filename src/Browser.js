import { connect } from 'puppeteer-real-browser';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';

export const AD_BLOCKLIST = [
  'doubleclick.net',
  'googlesyndication.com',
  'googletagmanager.com',
  'pubads.g.doubleclick',
  'pagead',
  'ads.',
  'adservice',
  'analytics',
  'tracking',
];

/**
 * Singleton Puppeteer browser wrapper.
 *
 * Usage:
 *   const b = new Browser();
 *   await b.init();
 *   await b.goto('https://example.com');
 *   await b.close();
 */
export default class Browser {
  /** @type {Browser | undefined} */
  static #instance;

  /** @type {import('puppeteer').Browser | undefined} */
  browser;

  /** @type {import('puppeteer').Page | undefined} */
  page;

  constructor() {
    if (Browser.#instance) return Browser.#instance;
    Browser.#instance = this;
  }

  async init() {
    // Already initialised – just restore the window and reuse.
    if (this.browser) {
      await this.restore();
      return;
    }

    const instance = await connect({
      headless: false,
      turnstile: true,
      args: [
        '--proxy-server=socks5://127.0.0.1:9050',
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--window-size=800,600',
      ],
      plugins: [StealthPlugin()],
    });

    this.browser = instance.browser;
    this.page = instance.page;

    await this.page.setRequestInterception(true);
    this.page.on('request', (req) => {
      if (AD_BLOCKLIST.some((pat) => req.url().includes(pat))) {
        req.abort();
      } else {
        req.continue();
      }
    });
  }

  async close() {
    if (!this.browser) return;
    try {
      await this.browser.close();
    } finally {
      this.browser = undefined;
      this.page = undefined;
      Browser.#instance = undefined;
    }
  }

  async minimize() {
    await this.#setWindowState('minimized');
  }

  async restore() {
    await this.#setWindowState('normal');
  }

  async #setWindowState(state = 'normal') {
    if (!this.page) return;
    try {
      const session = await this.page.createCDPSession();
      const { windowId } = await session.send('Browser.getWindowForTarget');
      await session.send('Browser.setWindowBounds', {
        windowId,
        bounds: { windowState: state },
      });
      await session.detach();
    } catch {
      // Non-fatal: CDP not always available (e.g. headless mode).
    }
  }

  /**
   * Navigate to a URL and return `false` when the page is a 404, `true` otherwise.
   *
   * @param {string} url
   * @param {{ timeout?: number }} [options]
   * @returns {Promise<boolean>}
   */
  async goto(url, { timeout = 30_000 } = {}) {
    try {
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout });
    } catch (err) {
      // Navigation timeout or net error – treat as unavailable.
      return false;
    }

    const is404 = await this.page.evaluate(() => {
      const h2 = document.querySelector('h2');
      const p = document.querySelector('.content p');
      return (
        (h2 && h2.textContent.trim() === '404') ||
        (p && p.textContent.includes('nicht gefunden'))
      );
    });

    return !is404;
  }
}