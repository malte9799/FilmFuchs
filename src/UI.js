import readline from 'readline';

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

class Status {
  constructor(...titleParts) {
    this.title = titleParts.join('');
    this.lines = [];
    this.frame = 0;
    this.running = true;

    UI.showCursor(false);
    UI.println('');

    this.interval = setInterval(() => this.render(), 80);
  }

  log(...msg) {
    UI.println();
    this.lines.push(msg.join(''));
  }

  replace(...msg) {
    this.lines.pop();
    this.lines.push(msg.join(''));
  }

  render() {
    const spinner = this.running
      ? SPINNER[this.frame++ % SPINNER.length]
      : `${UI.SECONDARY}┌`;

    UI.moveUp(this.lines.length + 1);
    UI.clearLine();
    UI.println(`${UI.PRIMARY}${spinner}${UI.R} ${UI.BOLD}${this.title}${UI.R}`);

    this.lines.forEach((line, i) => {
      UI.clearLine();
      const prefix = i === this.lines.length - 1 ? '└' : '│';
      UI.println(` ${UI.SECONDARY}${prefix}${UI.R} ${line}`);
    });
  }

  cleanup() {
    UI.showCursor(true);
    this.running = false;
    clearInterval(this.interval);

    UI.clearLine();
    for (let i = 0; i < this.lines.length + 1; i++) {
      UI.moveUp(1);
      UI.clearLine();
    }
  }

  done(close, ...msg) {
    UI.showCursor(true);
    if (close) {
      this.cleanup();
      UI.println(`${UI.GREEN}✔${UI.R} ${this.title}`);
      if (msg.length) UI.println(`${UI.DIM}${msg.join('')}${UI.R}`);
    } else {
      this.running = false;
      clearInterval(this.interval);
      if (msg.length) {
        this.log(...msg);
        this.render();
      }
    }
  }
}

export default class UI {
  /* ── Factory ──────────────────────────────────────────────── */

  static Status = (...msg) => new Status(...msg);

  /* ── Output helpers ───────────────────────────────────────── */

  static println = (...msg) => console.log(msg.join('') + UI.R);
  static print = (...msg) => process.stdout.write(msg.join('') + UI.R);
  static clearLine = () => process.stdout.write('\r\x1b[K');
  static moveUp = (n) => process.stdout.write(`\x1b[${n}A`);
  static showCursor = (show = true) =>
    process.stdout.write(show ? '\x1b[?25h' : '\x1b[?25l');

  /* ── ANSI escapes ─────────────────────────────────────────── */

  static R         = '\x1b[0m';
  static BOLD      = '\x1b[1m';
  static DIM       = '\x1b[2m';
  static UNDERLINE = '\x1b[4m';
  static BRIGHT    = '\x1b[22m';
  static GREEN     = '\x1b[32m';
  static RED       = '\x1b[31m';
  static BLUE      = '\x1b[34m';
  static MAGENTA   = '\x1b[35m';
  static WHITE     = '\x1b[37m';
  static YELLOW    = '\x1b[33m';

  /* ── Brand colours (RGB) ──────────────────────────────────── */

  static #primary   = [223, 123, 114];
  static #secondary = [255, 255, 184];

  static PRIMARY   = `\x1b[38;2;${[223, 123, 114].join(';')}m`;
  static SECONDARY = `\x1b[38;2;${[255, 255, 184].join(';')}m`;
  static BGPRIMARY = `\x1b[48;2;${[223, 123, 114].join(';')}m`;

  /* ── Input ────────────────────────────────────────────────── */

  /**
   * Read a single line from stdin.
   *
   * @param {string} question  Prompt text (may contain ANSI escapes).
   * @returns {Promise<string>}
   */
  static async lineInput(question) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    return new Promise((resolve, reject) => {
      const onSigint = () => {
        UI.println();
        rl.close();
        reject(new Error('Aborted'));
      };

      rl.on('SIGINT', onSigint);
      rl.question(question, (ans) => {
        rl.removeListener('SIGINT', onSigint);
        rl.close();
        resolve(ans.trim());
      });
    });
  }

  /**
   * Interactive keyboard-driven menu.
   *
   * @template T
   * @param {T[]} items
   * @param {(item: T) => string} labelFn
   * @param {string} title
   * @param {{ multi?: boolean }} [options]
   * @returns {Promise<T[]>}
   */
  static async menu(items, labelFn, title, { multi = false } = {}) {
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume().setEncoding('utf8');

    let cursor = 0;
    let start = 0;
    const PAGE = 10;
    const selected = new Set();
    let lastRenderLines = 0;

    const clampWindow = () => {
      const mid = Math.floor((PAGE / 2)-.5);
      start = cursor - mid;
      if (start < 0) start = 0;
      if (start + PAGE > items.length) start = Math.max(0, items.length - PAGE);
    };

    const render = () => {
      UI.showCursor(false);
      let lines = 0;

      UI.println(UI.BRIGHT, UI.PRIMARY, '? ', UI.R, UI.BRIGHT, title);
      lines++;

      const hasAbove = start > 0;
      const hasBelow = start + PAGE < items.length;
      const arrow = (sym, n) => `${UI.DIM}${sym} ${n} more${UI.R}`;

      if (hasAbove) {
        UI.println(arrow('▲', start));
        lines++;
      }

      // Fix: slice directly from `start` — `hasAbove` must not shrink the window.
      const visible = items.slice(start, start + PAGE);

      visible.forEach((item, i) => {
        const index = start + i;
        const isCursor = index === cursor;
        const isSel    = selected.has(index);
        const cur  = isCursor ? `${UI.BLUE}❱` : ' ';
        const sel  = multi ? (isSel ? `${UI.GREEN}◉ ` : `${UI.DIM}○${UI.R} `) : '';
        UI.println(`${cur} ${UI.R}`, sel, labelFn(item));
        lines++;
      });

      if (hasBelow) {
        UI.println(arrow('▼', items.length - (start + PAGE)));
        lines++;
      }

      UI.println();
      lines++;

      const hint =
        `${UI.BRIGHT}${UI.PRIMARY}<↑↓>${UI.R}${UI.DIM} navigate` +
        (multi ? ` | ${UI.BRIGHT}${UI.PRIMARY}<space>${UI.R}${UI.DIM} select` : '') +
        ` | ${UI.BRIGHT}${UI.PRIMARY}<enter>${UI.R}${UI.DIM} confirm`;
      UI.println(hint);
      lines++;

      lastRenderLines = lines;
    };

    const clear = () => {
      for (let i = 0; i < lastRenderLines; i++) {
        UI.moveUp(1);
        UI.clearLine();
      }
    };

    render();

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.removeListener('data', onData);
        UI.showCursor(true);
      };

      const onData = (key) => {
        // Ctrl-C
        if (key === '\u0003') {
          cleanup();
          reject(new Error('Aborted'));
          return;
        }

        if (key === '\x1b[A') cursor = (cursor - 1 + items.length) % items.length;
        if (key === '\x1b[B') cursor = (cursor + 1) % items.length;
        clampWindow();

        if (key === ' ' && multi) {
          selected.has(cursor) ? selected.delete(cursor) : selected.add(cursor);
        }

        if (key === '\r' || key === '\n') {
          if (!multi || selected.size === 0) selected.add(cursor);

          const result = Array.from(selected)
            .sort((a, b) => a - b)
            .map((i) => items[i]);

          cleanup();
          clear();

          UI.println(`${UI.BRIGHT}${UI.PRIMARY}? ${UI.R}${UI.BRIGHT}${title}`);
          result.forEach((item) => {
            UI.println(`${UI.BRIGHT}${UI.GREEN}✔${UI.R} ${labelFn(item)}`);
          });
          UI.println();

          resolve(result);
        } else {
          clear();
          render();
        }
      };

      process.stdin.on('data', onData);
    });
  }
}