import readline from 'readline';

class Theme {
    static primary = [223, 123, 114];
    static secondary = [255, 255, 184];
}

const ANSI = {
    primary: `\x1b[38;2;${Theme.primary.join(';')}m`,
    bgPrimary: `\x1b[48;2;${Theme.primary.join(';')}m`,
    secondary: `\x1b[38;2;${Theme.secondary.join(';')}m`,
    bgSecondary: `\x1b[48;2;${Theme.secondary.join(';')}m`,

    reset: '\x1b[0m',
    _: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    italic: '\x1b[3m',
    underline: '\x1b[4m',
    blink: '\x1b[5m',
    blink2: '\x1b[6m',
    inverse: '\x1b[7m',
    hidden: '\x1b[8m',
    strikethrough: '\x1b[9m',

    black: '\x1b[30m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    white: '\x1b[37m',

    bgBlack: '\x1b[40m',
    bgRed: '\x1b[41m',
    bgGreen: '\x1b[42m',
    bgYellow: '\x1b[43m',
    bgBlue: '\x1b[44m',
    bgMagenta: '\x1b[45m',
    bgCyan: '\x1b[46m',
    bgWhite: '\x1b[47m',
    /**
     * @param {number} r
     * @param {number} g
     * @param {number} b
     * @returns {string}
     */
    rgb: (r, g, b) => `\x1b[38;2;${r};${g};${b}m`,
    /**
     * @param {number} r
     * @param {number} g
     * @param {number} b
     * @returns {string}
     */
    bgRgb: (r, g, b) => `\x1b[48;2;${r};${g};${b}m`,
    /**
     * @param {number|number[]} r
     * @param {number} [g]
     * @param {number} [b]
     * @returns {string}
     */
    underlineRgb: (r, g, b) => {
        Array.isArray(r) ? ({ r, g, b } = { r: r[0], g: r[1], b: r[2] }) : '';
        return `${ANSI.underline}\x1b[58;2;${r};${g};${b}m`;
    },
};

/**
 * @param {unknown} text
 * @param {...unknown} args
 * @returns {string}
 */
function format(text, ...args) {
    let i = 0;
    return String(text).replace(/%[sdj]/g, () => String(args[i++]));
}

/**
 * @param {string[]} styles
 * @param {unknown} text
 * @param {unknown[]} args
 * @returns {string}
 */
function render(styles, text, args) {
    const formatted = args.length ? format(text, ...args) : String(text);
    const resolved = styles.map((s) => (typeof s === 'function' ? s() : s)).join('');
    return resolved + formatted + ANSI.reset;
}

/**
 * @param {string[]} [styles]
 * @returns {Function}
 */
function createUI(styles = []) {
    const fn = ((text = '\n', ...args) => {
        const out = render(styles, text, args);
        process.stdout.write(out);
        return createUI(styles);
    });

    for (const [key, value] of Object.entries(ANSI)) {
        Object.defineProperty(fn, key, {
            get() {
                if (typeof value === 'function') {
                    return (...args) => createUI([...styles, value(...args)]);
                }
                return createUI([...styles, value]);
            },
        });
    }
    return fn;
}

export const UI = Object.assign(createUI(), {
    Status: (...title) => new Status(...title),
    ANSI: ANSI,
    cursor: {
        hide: () => process.stdout.write('\x1b[?25l'),
        show: () => process.stdout.write('\x1b[?25h'),
        up: (n = 1) => process.stdout.write(`\x1b[${n}A`),
        down: (n) => process.stdout.write(`\x1b[${n}B`),
    },

    clear: () => process.stdout.write('\x1b[2K'),
    clearLine: () => process.stdout.write('\x1b[2K'),
    clearEnd: () => process.stdout.write('\x1b[0J'),
    clearStart: () => process.stdout.write('\x1b[1J'),
    /**
     * @param {number} n
     */
    clearLines: (n) => {
        UI.cursor.up(n);
        UI.clearEnd();
    },
    /**
     * @param {string} question
     * @returns {Promise<string>}
     */
    lineInput: async (question) => {
        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
        });

        return new Promise((resolve, reject) => {
            const onSigint = () => {
                UI();
                rl.close();
                reject(('Aborted'));
            };

            rl.on('SIGINT', onSigint);
            rl.question(question, (ans) => {
                rl.removeListener('SIGINT', onSigint);
                rl.close();
                resolve(ans.trim());
            });
        });
    },
    /**
     * @param {any[]} items
     * @param {(item: any) => string} labelFn
     * @param {string} title
     * @param {{ multi?: boolean }} [options]
     * @returns {Promise<any[]>}
     */
    menu: async function (items, labelFn, title, options = { multi: false }) {
        const { multi = false } = options;

        if (process.stdin.isTTY) process.stdin.setRawMode(true);
        process.stdin.resume().setEncoding('utf8');

        let cursor = 0;
        let start = 0;
        const PAGE = 10;
        const selected = new Set();
        let lastRenderLines = 0;

        const clampWindow = () => {
            const mid = Math.floor(PAGE / 2);
            start = cursor - mid;
            if (start < 0) start = 0;
            if (start + PAGE > items.length) {
                start = Math.max(0, items.length - PAGE);
            }
        };

        const render = () => {
            UI.cursor.hide();
            let lines = 0;
            UI.primary('? ')._.bold(title)();
            lines++;
            const hasAbove = start > 0;
            const hasBelow = start + PAGE < items.length;

            if (hasAbove) {
                UI.dim('▲ ')(start)(' more')();
                lines++;
            }

            const visible = items.slice(start, start + PAGE);
            visible.forEach((item, i) => {
                const index = start + i;
                const isCursor = index === cursor;
                const isSel = selected.has(index);
                const cur = isCursor ? `${UI.ANSI.blue}❱` : ' ';
                const sel = multi ? (isSel ? `${UI.ANSI.green}◉ ` : `${UI.ANSI.dim}○${UI.ANSI.reset} `) : '';
                UI(cur)._(sel)(labelFn(item))();
                lines++;
            });

            if (hasBelow) {
                UI.dim('▼ ')(items.length - (start + PAGE), ' more')();
                lines++;
            }

            UI();
            lines++;
            lastRenderLines = lines;
        };

        const clear = () => {
            for (let i = 0; i < lastRenderLines; i++) {
                UI.cursor.up(1);
                UI.clear();
            }
        };

        render();

        return new Promise((resolve, reject) => {
            const cleanup = () => {
                process.stdin.setRawMode(false);
                process.stdin.pause();
                process.stdin.removeListener('data', onData);
                UI.cursor.show();
            };

            const onData = (key) => {
                if (key === '') {
                    cleanup();
                    reject(('Aborted'));
                    return;
                }

                if (key === '\x1b[A') cursor = (cursor - 1 + items.length) % items.length;
                if (key === '\x1b[B') cursor = (cursor + 1) % items.length;
                clampWindow();

                if (key === ' ' && multi) {
                    selected.has(cursor) ? selected.delete(cursor) : selected.add(cursor);
                }

                if (key === '\r' || key === '\n') {
                    if (!multi || selected.size === 0) {
                        selected.add(cursor);
                    }

                    const result = Array.from(selected)
                        .sort((a, b) => a - b)
                        .map((i) => items[i]);

                    cleanup();
                    clear();
                    UI.primary('? ')._.bold(title)();
                    result.forEach((item) => {
                        UI.green('✔ ')._(labelFn(item))();
                    });
                    UI();
                    resolve(result);
                    return;
                }

                clear();
                render();
            };

            process.stdin.on('data', onData);
        });
    },
});
export default UI;

export class StatusManager {
    /** @type {Status[]} */
    static instances = [];
    /** @type {ReturnType<typeof setInterval>|null} */
    static interval = null;
    static lastRenderedLines = 0;

    /** @param {Status} instance */
    static register(instance) {
        if (this.instances.length === 0) {
            UI.cursor.hide();
            this.interval = setInterval(() => this.renderAll(), 80);
        }
        this.instances.push(instance);
    }

    static clearCurrentView() {
        if (this.lastRenderedLines > 0) {
            UI.cursor.up(this.lastRenderedLines);
            UI.clearEnd();
            this.lastRenderedLines = 0;
        }
    }

    static unregisterAll() {
        for (const instance of this.instances) {
            StatusManager.unregister(instance);
        }
    }

    /** @param {Status} instance */
    static unregister(instance) {
        this.clearCurrentView();

        this.instances = this.instances.filter((i) => i !== instance);
        instance.render();

        if (this.instances.length === 0 && this.interval) {
            clearInterval(this.interval);
            this.interval = null;
            UI.cursor.show();
        } else {
            this.renderAll();
        }
    }

    static renderAll() {
        if (this.lastRenderedLines > 0) {
            UI.cursor.up(this.lastRenderedLines);
        }

        let count = 0;
        for (const instance of this.instances) {
            instance.render();
            count += instance.lines.length + 1;
        }
        this.lastRenderedLines = count;
    }
}

export class Status {
    static SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    /** @type {string} */
    title;
    /** @type {string[]} */
    lines = [];
    /** @type {number} */
    frame = 0;
    /** @type {boolean} */
    running = true;
    /** @type {number} */
    startTime;
    /** @type {string|undefined} */
    finishedHeader;

    constructor(...title) {
        this.title = title.join('');
        this.startTime = performance.now();

        // Push initial spacing so the first render doesn't overwrite existing logs
        UI();
        StatusManager.lastRenderedLines++;

        StatusManager.register(this);
    }

    log(...msg) {
        if (!this.running) return;
        this.lines.push(msg.join(''));
        StatusManager.lastRenderedLines++;
        UI();
    }

    replace(...msg) {
        if (!this.running) return;
        if (this.lines.length > 0) this.lines.pop();
        this.lines.push(msg.join(''));
    }

    render() {
        const elapsed = (performance.now() - this.startTime) / 1000;
        const elapsedText = elapsed > 0.1 ? `${elapsed.toFixed(0)}s` : '';

        // Render Title Line
        UI.clear();
        if (this.finishedHeader) {
            UI(this.finishedHeader)();
        } else {
            const spinner = this.running ? Status.SPINNER[this.frame++ % Status.SPINNER.length] : `${UI.ANSI.green}✔`;
            UI.primary.underlineRgb(Theme.secondary)(spinner)._(' ').bold(this.title)._.dim(' ')(elapsedText)();
        }

        // Render Child Lines
        this.lines.forEach((line, i) => {
            UI.clear();
            const prefix = i === this.lines.length - 1 ? '└' : '│';
            UI.secondary(prefix)._(' ')(line)();
        });
    }

    /**
     * @param {{ close?: boolean, status?: 'success'|'warning'|'error'|'custom', time?: boolean }} [opts]
     * @param {...string} msg
     */
    done({ close = true, status = 'success', time = true } = {}, ...msg) {
        if (!this.running) return;
        const Tms = performance.now() - this.startTime;
        const Ts = Tms / 1000;
        const finalMsg = msg.length ? msg.join('') : this.title;
        // const timeDisplay = time ? UI.ANSI.reset + UI.ANSI.dim + (Ts > 1 ? ` ${Ts.toFixed(1)}s` : ` ${Tms.toFixed(0)}ms`) + UI.ANSI.reset : '';
        const timeDisplay = time ? UI.ANSI.reset + UI.ANSI.dim + (Ts >= 10 ? ` ${Ts.toFixed(1)}s` : `  ${Ts.toFixed(1)}s`) + UI.ANSI.reset : '';

        this.running = false;

        const prefix =
            ({
                success: `${UI.ANSI.green}✔`,
                warning: `${UI.ANSI.yellow}${UI.ANSI.bold}!`,
                error: `${UI.ANSI.red}✖`,
                custom: '',
            }[status] || '') +
            UI.ANSI.reset +
            ' ';
        if (close) {
            if (finalMsg.includes('\n')) {
                const [first, ...rest] = finalMsg.split('\n');
                this.finishedHeader = prefix + UI.ANSI.bold + first + UI.ANSI.reset + timeDisplay + '\n' + rest.join('\n');
            } else this.finishedHeader = prefix + UI.ANSI.bold + finalMsg + timeDisplay;
            this.lines = [];
        } else {
            this.finishedHeader = UI.ANSI.underlineRgb(Theme.secondary) + prefix + UI.ANSI.bold + this.title + timeDisplay;
            if (msg.length) this.lines.push(UI.ANSI.bold + msg.join(''));
        }
        StatusManager.unregister(this);
    }
}
