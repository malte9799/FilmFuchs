import { connect } from 'puppeteer-real-browser';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import net from 'net';
import TMDB from './tmdb.js';
import UI, { StatusManager } from './ui.js';

const originalEmit = process.emit;
process.emit = function (name, data, ...rest) {
    if (name === 'warning' && data?.message?.includes('SOCKS5')) return false;
    return originalEmit.apply(process, [name, data, ...rest]);
};
import { fetch, ProxyAgent } from 'undici';
const PROXY = 'socks5://127.0.0.1:9050';
const dispatcher = new ProxyAgent(PROXY);

export const LINKS = [
    'voe.sx',
    'vide0.net',
    'dhtpre.com',
    'veev.to',
    'veevcdn.co',
    'filemoon.to',
    'streamtape.com',
    'doodstream.com',
    'mp4upload.com',
    'vidoza.net',
    'dsvplay.com',
    'vinovo.to',
    'filelions.to',
];

/**
 * @param {string} html
 * @param {string[]} [links]
 * @returns {string[]}
 */
function findLinks(html, links = LINKS) {
    const escaped = links.map((l) => l.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const regex = new RegExp(`(?:https?:)?\\/\\/(?:www\\.)?(?:${escaped.join('|')})(?:[\\/?#][^\\s"'<>]*)?`, 'gi');
    return [...new Set(html.match(regex) ?? [])];
}

/** @param {string} text */
const makeSlug = (text) =>
    (text ?? '')
        .toLowerCase()
        .replace(/'/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {Promise<any>} promise
 * @param {AbortSignal} signal
 * @returns {Promise<any>}
 */
const abortRace = (promise, signal) => {
    if (signal.aborted) return Promise.reject(new Error('aborted'));
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }),
    ]);
};

/**
 * @param {string} proxy
 * @param {number} [timeout]
 * @returns {Promise<boolean>}
 */
async function CheckTorService(proxy, timeout = 1000) {
    return new Promise((resolve) => {
        const socket = net.connect(proxy);
        let done = false;

        const finish = (value) => {
            if (done) return;
            done = true;
            socket.destroy();
            resolve(value);
        };

        socket.on('connect', () => finish(true));
        socket.on('error', () => finish(false));
        socket.setTimeout(timeout, () => finish(false));
    });
}

export class MovieScraper {
    /** @type {any} */
    browser;
    /** @type {any} */
    page;

    /** @type {{ tmdb?: string, imdb?: string, search_title?: string }} */
    ctx;

    constructor(ctx) {
        this.ctx = ctx;
    }

    async init() {
        const status = UI.Status('Fetching Movie ', JSON.stringify(this.ctx));
        let movie = null;
        if (this.ctx.tmdb) {
            const url = `movie/${this.ctx.tmdb}?append_to_response=external_ids`;
            status.log(`${UI.ANSI.dim}→ TMDB/${url}`);
            movie = await TMDB.fetch(url);
            // FIXME:
        }
        if (this.ctx.imdb) {
            const url = `find/${this.ctx.imdb}?external_source=imdb_id`;
            status.log(`${UI.ANSI.dim}→ TMDB/${url}`);
            const res = await TMDB.fetch(url);
            if (res.movie_results) {
                movie = res.movie_results[0];
                movie.imdb_id = this.ctx.imdb;
            } else status.log(`${UI.ANSI.red}✗ IMDB ${this.ctx.imdb} not found`);
        }
        if (this.ctx.search_title) {
            const url = `search/movie?query=${encodeURIComponent(this.ctx.search_title)}`;
            status.log(`${UI.ANSI.dim}→ TMDB/${url}`);
            const res = await TMDB.fetch(url);
            if (res.results) {
                status.log(`${UI.ANSI.dim}found: ${res.results.map((e) => e.title).join(', ')}`);
                movie = res.results[0];
                movie.imdb_id = await TMDB.getIMDB(movie.id, 'movie');
            } else status.log(`${UI.ANSI.red}✗ No results for '${this.ctx.search_title}'`);
        }

        if (!movie) {
            status.done({ close: false, status: 'error' }, `Can't find Movie. tmdb: ${this.ctx.tmdb}  imdb: ${this.ctx.imdb}  Search: '${this.ctx.search_title}'`);
            return;
        }
        status.done(
            { time: false },
            `Scraping Movie: ${UI.ANSI.primary}${movie.title} ${UI.ANSI.dim}(${movie.release_date?.split('-')[0]})${UI.ANSI.reset}${UI.ANSI.dim} tmdb: ${movie.id}  imdb: ${movie.imdb_id}`,
        );

        if (!CheckTorService(PROXY)) {
            UI.red('Tor not running')();
            return;
        }

        UI.dim('Starting Browser')()();
        const instance = await connect({
            headless: true,
            turnstile: false,
            args: [`--proxy-server=${PROXY}`, '--no-sandbox', '--disable-setuid-sandbox'],
            plugins: [StealthPlugin()],
        });

        this.browser = instance.browser;
        this.page = instance.page;

        await this.scrape(movie);
    }

    /**
     * @param {any} movie
     */
    async scrape(movie) {
        await Promise.all([this.moviedream(String(movie.imdb_id)), this.einschalten(String(movie.id)), this.filmpalast(movie)]);

        await this.browser.close();
    }

    async moviedream(imdb) {
        const status = UI.Status('Moviedream.cx');
        const url = `https://moviedream.cx/film/${imdb.replace('tt', '')}/deutsch`;
        status.log(`${UI.ANSI.dim}Opening new page`);
        const page = await this.browser.newPage();

        try {
            status.log(`${UI.ANSI.dim}→ ${url}`);
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 10000 });
            const html = await page.content();
            const links = findLinks(html);
            status.done({}, 'Moviedream.cx\n   ', UI.ANSI.reset, UI.ANSI.secondary, links.join('\n   '));
            return links;
        } catch (e) {
            status.done({ close: false, status: 'error' }, UI.ANSI.red, e.message);
        } finally {
            status.done({}, 'DONE');
            await page.close().catch(() => {});
        }
    }

    async einschalten(tmdb) {
        const status = UI.Status('Einschalten.in');
        const url = `https://einschalten.in/movies/${tmdb}`;
        status.log(`${UI.ANSI.dim}Opening new page`);
        const page = await this.browser.newPage();

        try {
            status.log(`${UI.ANSI.dim}→ ${url}`);
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 10000 });
            status.log(`${UI.ANSI.dim}Clicking play`);
            await page.click('o-movie-player>div>div>button');
            status.log(`${UI.ANSI.dim}Waiting for iframe`);
            await page.waitForSelector('iframe');

            const html = await page.content();
            const links = findLinks(html);
            status.done({}, 'Einschalten.in\n   ', UI.ANSI.reset, UI.ANSI.secondary, links.join('\n   '));
            return links;
        } catch (e) {
            status.done({ close: false, status: 'error' }, UI.ANSI.red, e.message);
        } finally {
            status.done({}, 'DONE');
            await page.close().catch(() => {});
        }
    }

    /**
     * @param {any} movie
     * @param {boolean} [retry]
     * @param {any} [status]
     * @returns {Promise<string[]>}
     */
    async filmpalast(movie, retry = true, status = null) {
        status = status ? status : UI.Status('Filmpalast.to');
        const slug = makeSlug(movie.title);
        let term;
        const baseUrl = `https://filmpalast.to/stream/${slug}`;

        try {
            status.log(`${UI.ANSI.dim}→ ${baseUrl.slice(8)}`);
            const response = await fetch(baseUrl, { dispatcher });
            const links = [];
            if (response.ok) {
                const html = await response.text();
                links.push(...findLinks(html));
            }

            if (retry && links.length === 0) {
                status.log(`${UI.ANSI.yellow}Direct link not found`);
                status.log(`${UI.ANSI.dim}→ filmpalast.to/autocomplete.php?term=${movie.title}`);

                try {
                    const autoRes = await fetch('https://filmpalast.to/autocomplete.php', {
                        dispatcher,
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: new URLSearchParams({ term: movie.title }),
                    });
                    if (!autoRes.ok) throw new Error(`HTTP ${autoRes.status}`);

                    const json = await autoRes.json();
                    const ranked = MovieScraper.#rankTitles(movie, json);

                    if (ranked.length > 0) {
                        const rest = ranked.length > 1 ? `${UI.ANSI.dim} [${ranked.slice(1).join(', ')}]` : '';
                        status.log(`${UI.ANSI.green}✓ ${ranked[0]}${rest}`);
                        return this.filmpalast({ ...movie, title: ranked[0] }, false, status);
                    }
                } catch (err) {
                    status.log(`${UI.ANSI.red}✗ Autocomplete failed: ${err}`);
                }

                status.log(`${UI.ANSI.yellow}Autocomplete not found`);

                try {
                    term = movie.title.replace(/^\w+: /, '').trim();
                    const searchUrl = `https://filmpalast.to/search/title/${encodeURIComponent(term)}`;
                    status.log(`${UI.ANSI.dim}→ ${searchUrl.slice(8)}`);
                    const searchRes = await fetch(searchUrl, { dispatcher });
                    if (!searchRes.ok) throw new Error(`HTTP ${searchRes.status}`);

                    const searchHtml = await searchRes.text();
                    let searchLinks = findLinks(searchHtml, ['filmpalast.to/stream']);
                    searchLinks = searchLinks.map((e) => e.replace(/^.+?filmpalast\.to\/stream\//, ''));
                    const ranked = MovieScraper.#rankTitles(movie, searchLinks);

                    if (ranked.length > 0) {
                        const rest = ranked.length > 1 ? `${UI.ANSI.dim} [${ranked.slice(1).join(', ')}]` : '';
                        status.log(`${UI.ANSI.green}✓ ${ranked[0]}${rest}`);
                        return this.filmpalast({ ...movie, title: ranked[0] }, false, status);
                    }
                } catch (err) {
                    status.log(`${UI.ANSI.red}✗ Search failed: ${err}`);
                }

                status.done({ close: false, status: 'error' }, `Can't find Movie. slug:'${slug}' term:'${term}'`);
                return [];
            }

            status.done({ close: true }, 'Filmpalast.to\n   ', UI.ANSI.reset, UI.ANSI.secondary, links.join('\n   '));
            return links;
        } catch (err) {
            status.done({ close: false, status: 'error' }, err);
            return [];
        }
    }

    /**
     * @param {any} movie
     * @param {string[]} titles
     * @returns {string[]}
     */
    static #rankTitles(movie, titles) {
        const words = (t) => new Set(t.toLowerCase().match(/\b\w+\b/g) ?? []);

        return titles
            .map((title) => {
                const queryNorm = movie.title.toLowerCase().trim();
                const titleNorm = title.toLowerCase().trim();

                if (titleNorm === queryNorm) return { title, score: Infinity };

                const s1 = words(movie.title);
                const s2 = words(title);
                const intersection = [...s1].filter((w) => s2.has(w));
                const union = new Set([...s1, ...s2]);
                const jaccard = union.size ? intersection.length / union.size : 0;

                const prefixBonus = titleNorm.startsWith(queryNorm) || queryNorm.startsWith(titleNorm) ? 0.3 : 0;
                const lengthPenalty = s2.size < s1.size ? 0.2 : 0;

                return { title, score: jaccard + prefixBonus - lengthPenalty };
            })
            .sort((a, b) => b.score - a.score)
            .map((e) => e.title);
    }
}

export class TvScraper {
    /** @type {any} */
    browser;
    /** @type {any} */
    page;
    /** @type {any} */
    status;

    /** @type {{ tmdb?: string, imdb?: string, search_title?: string, seasons: Record<number, number[]>, episodes?: { s: number, e: number }[] }} */
    ctx;

    constructor(ctx) {
        ctx.episodes = Object.entries(ctx.seasons).flatMap(([s, arr]) => arr.map((e) => ({ s: Number(s), e })));
        this.ctx = ctx;
    }

    async init() {
        const status = UI.Status('Fetching Series ', JSON.stringify({ tmdb: this.ctx.tmdb, imdb: this.ctx.imdb, search_title: this.ctx.search_title }));
        let tv = null;
        let episodes = new Set(this.ctx.episodes);
        if (this.ctx.search_title) {
            const url = `search/tv?query=${encodeURIComponent(this.ctx.search_title)}`;
            status.log(`${UI.ANSI.dim}→ TMDB/${url}`);
            const res = await TMDB.fetch(url);
            if (res.results) {
                status.log(`${UI.ANSI.dim}found: ${res.results.map((e) => e.name).join(', ')}`);
                tv = res.results[0];
                tv.imdb_id = await TMDB.getIMDB(tv.id, 'tv');
            } else status.log(`${UI.ANSI.red}✗ No results for '${this.ctx.search_title}'`);
        }
        if (this.ctx.tmdb) {
            const url = `tv/${this.ctx.tmdb}?append_to_response=external_ids`;
            status.log(`${UI.ANSI.dim}→ TMDB/${url}`);
            tv = await TMDB.fetch(url);
            tv.imdb_id = tv.external_ids?.imdb_id;
        }
        if (this.ctx.imdb) {
            const url = `find/${this.ctx.imdb}?external_source=imdb_id`;
            status.log(`${UI.ANSI.dim}→ TMDB/${url}`);
            const res = await TMDB.fetch(url);
            if (res.tv_results?.length) tv = Object.assign(res.tv_results[0], { imdb_id: this.ctx.imdb });
            else if (res.tv_season_results?.length) {
                console.log('SE', res.tv_season_results);
                const url = `tv/${res.tv_season_results[0].id}?append_to_response=external_ids`;
                status.log(`${UI.ANSI.dim}→ TMDB/${url}`);
                tv = await TMDB.fetch(url);
            } else if (res.tv_episode_results?.length) {
                const ep = res.tv_episode_results[0];
                episodes.add({ s: ep.season_number, e: ep.episode_number });
                const url = `tv/${ep.show_id}?append_to_response=external_ids`;
                status.log(`${UI.ANSI.dim}→ TMDB/${url}`);
                tv = await TMDB.fetch(url);
            }
            if (!res.tv_results && !res.tv_season_results && !res.tv_episode_results) status.log(`${UI.ANSI.red}✗ IMDB ${this.ctx.imdb} not found`);
        }
        if (!tv) {
            status.done({ close: false, status: 'error' }, `Can't find TV. tmdb: ${this.ctx.tmdb}  imdb: ${this.ctx.imdb}  Search: '${this.ctx.search_title}'`);
            return;
        }
        const year = (tv.first_air_date || '').split('-')[0];
        status.done({ time: false }, `Scraping TV: ${UI.ANSI.primary}${tv.name} ${UI.ANSI.dim}(${year})${UI.ANSI.reset}${UI.ANSI.dim} tmdb: ${tv.id}  imdb: ${tv.external_ids.imdb_id}`);

        if (!CheckTorService(PROXY)) {
            UI.red('Tor not running')();
            return;
        }

        UI.dim('Starting Browser... ');
        const instance = await connect({
            headless: false,
            turnstile: true,
            args: [`--proxy-server=${PROXY}`, '--no-sandbox', '--disable-setuid-sandbox', '--window-size=80,60'],
            plugins: [StealthPlugin()],
        });
        UI.green('✓ ready')()();

        this.browser = instance.browser;
        this.page = instance.page;

        try {
            await this.scrape(tv, Array.from(episodes));
        } catch (e) {
            console.error(e);
        }
        StatusManager.unregisterAll();
        await this.browser.close();
    }

    /**
     * @param {any} tv
     * @param {{ s: number, e: number }[]} episodes
     */
    async scrape(tv, episodes) {
        this.status = UI.Status('Scraping s.to');
        let slug = makeSlug(tv.name);

        const probeUrl = `https://s.to/serie/${slug}/staffel-${episodes[0].s}/episode-${episodes[0].e}`;

        this.status.log(`${UI.ANSI.dim}→ ${probeUrl}`);
        // const probe = await this.page.goto(probeUrl);
        const probe = await fetch(probeUrl, { dispatcher });

        if (!probe?.ok) {
            this.status.log(`${UI.ANSI.yellow}Direct URL not found – searching…`);
            const picked = await this.#search(tv.name);
            if (!picked?.slug) {
                this.status.done({ close: false, status: 'error' }, 'Nichts gefunden ', tv.name);
                return [];
            }
            slug = picked.slug;
        }

        this.status.done({}, 'Scraping ', UI.ANSI.reset, UI.ANSI.primary, `https://s.to/serie/${slug}`);

        for (const [idx, ep] of episodes.entries()) {
            const pad = (n) => String(n).padStart(2, '0');
            const label = `S${pad(ep.s)}E${pad(ep.e)}`;
            const url = `https://s.to/serie/${slug}/staffel-${ep.s}/episode-${ep.e}`;

            this.status = UI.Status(UI.ANSI.primary, label, UI.ANSI.red, UI.ANSI.secondary, ` [${idx + 1}/${episodes.length}] `);

            this.status.log(`${UI.ANSI.dim}→ ${url}`);
            this.status.log(`${UI.ANSI.dim}Loading page…`);

            const collectStreamLinks = () => {
                const found = new Map();

                const handler = (req) => {
                    const url = req.url();
                    try {
                        const { hostname } = new URL(url);
                        if (LINKS.some((host) => hostname === host || hostname.endsWith(`.${host}`))) {
                            found.set(url, true);
                        }
                    } catch {}
                };

                this.page.on('request', handler);

                return {
                    stop: () => this.page.off('request', handler),
                    links: () => [...found.keys()],
                };
            };

            const sniffer = collectStreamLinks();
            const results = [];

            try {
                const found = await this.page.goto(url);

                if (!found) {
                    this.status.log(`${UI.ANSI.red}✗ 404 – page not found`);
                    this.status.done({ close: false }, UI.ANSI.red, 'Failed');
                    // results.push({ season: ep.s, episode: ep.e, url, status: '404' });
                    continue;
                }

                this.status.log(`${UI.ANSI.dim}Waiting for stream links…`);
                const links = await this._captureStreams(sniffer);
                this.status.log(`${UI.ANSI.dim}Links found…`);
                results.push(...links);
                // UI.println(UI.ANSI.green, '✔ ', UI.ANSI.primary, label, ' ', UI.ANSI.secondary, firstLink, '  ', UI.ANSI.reset, ep.name);
            } finally {
                // Always stop the listener – prevents cross-episode request pollution.
                sniffer.stop();
                // status.done({}, 'Moviedream.cx\n   ', UI.ANSI.reset, UI.ANSI.secondary, links.join('\n   '));
                this.status.done({}, UI.ANSI.primary, label, ' ', UI.ANSI.secondary, results[0], '  ');
            }
        }

        this.page.close();
    }

    /** @param {string} query */
    async #search(query) {
        const url = `https://s.to/suche?term=${encodeURIComponent(query)}&tab=shows`;
        this.status.log(`${UI.ANSI.dim}→ ${url}`);
        await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });

        const results = await this.page.evaluate(() => {
            const group = document.querySelector('[data-group="shows"]');
            if (!group) return [];
            return [...group.querySelectorAll('.cover-card')]
                .map((card) => {
                    const anchor = card.closest('a[href]') ?? card.querySelector('a[href]');
                    const href = anchor?.getAttribute('href') ?? null;
                    const title = card.querySelector('.show-title')?.textContent.trim() || card.querySelector('img')?.alt || '';
                    const slug = href ? href.replace(/^\/(serie|filme)\//, '') : null;
                    return { title, slug };
                })
                .filter((r) => r.slug);
        });

        if (!results.length) {
            this.status.log(`${UI.ANSI.red}✗ No search results`);
            return null;
        }

        // const chosen = await UI.menu(results, (o) => o.title, `Which show do you mean? ${UI.DIM}(${results.length} results)`);

        return results.length ? { title: results[0].title, slug: results[0].slug } : null;
    }

    /** @param {any} sniffer */
    async _captureStreams(sniffer) {
        const TOTAL_TIMEOUT = 15_000;
        const POLL = 200;

        const controller = new AbortController();

        // Run the modal resolver concurrently; abort it as soon as we have links.
        const modalDone = this.resolvePlayerModal({
            timeout: TOTAL_TIMEOUT,
            signal: controller.signal,
        }).catch(() => false);

        const deadline = Date.now() + TOTAL_TIMEOUT;

        while (Date.now() < deadline) {
            await sleep(POLL);

            const links = sniffer.links();
            if (links.length > 0) {
                controller.abort();
                await modalDone; // Let the resolver clean up.
                sniffer.stop();
                return links;
            }
        }

        controller.abort();
        await modalDone;
        sniffer.stop();
        return sniffer.links();
    }

    /**
     * @param {{ timeout?: number, signal?: AbortSignal }} [opts]
     */
    async resolvePlayerModal({ timeout = 60_000, signal = new AbortController().signal } = {}) {
        try {
            await abortRace(
                this.page.waitForSelector('#playerPrepareModal', { visible: true, timeout: 8_000 }),
                signal,
            );
        } catch {
            return true; // Modal not present – nothing to do.
        }

        if (signal.aborted) return false;

        this.status.log(`Captures detected!`);
        const deadline = Date.now() + timeout;

        // ALTCHA
        const altchaVisible = await this.page.evaluate(() => {
            const el = document.querySelector('#player-prepare-altcha');
            return el && el.style.display !== 'none' && el.offsetParent !== null;
        });

        if (altchaVisible) {
            await this._solveAltcha(deadline, signal);
        } else {
            this.status.log(`${UI.ANSI.dim}ALTCHA not required`);
        }

        if (signal.aborted) return false;

        // Turnstile
        const turnstileDone = await this.page.evaluate(() => {
            const el = document.querySelector('input[name="cf-turnstile-response"]');
            return el && el.value.length > 0;
        });

        if (!turnstileDone) {
            await this._waitForTurnstile(deadline, signal);
        } else {
            this.status.log(`${UI.ANSI.green}Turnstile ✓`);
        }

        if (signal.aborted) return false;

        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            this.status.log(`${UI.ANSI.red}✗ Captcha timeout`);
            return false;
        }

        try {
            await this.page.waitForSelector('#player-prepare-form button[type="submit"]', { visible: true, timeout: remaining });
            if (signal.aborted) return false;
            await this.page.click('#player-prepare-form button[type="submit"]');
            this.status.log(`${UI.ANSI.green}Captures submitted ✓`);
        } catch {
            this.status.log(`${UI.ANSI.dim}No submit button – continuing`);
        }

        return true;
    }

    /**
     * @param {number} deadline
     * @param {AbortSignal} signal
     */
    async _solveAltcha(deadline, signal) {
        const sel = 'altcha-widget input[type="checkbox"]';
        const remaining = () => Math.max(0, deadline - Date.now());

        try {
            await abortRace(this.page.waitForSelector(sel, { timeout: remaining() }), signal);
        } catch {
            this.status.log(`${UI.ANSI.dim}ALTCHA not required`);
            return;
        }

        if (signal.aborted) return;

        this.status.log(`${UI.ANSI.dim}Solving ALTCHA Capture…`);

        const box = await this.page.$(sel);
        await box?.click();

        try {
            await abortRace(
                this.page.waitForFunction(
                    () => {
                        const el = document.querySelector('altcha-widget .altcha');
                        return el && el.dataset.state === 'verified';
                    },
                    { timeout: remaining(), polling: 400 },
                ),
                signal,
            );
            if (!signal.aborted) this.status.log(`${UI.ANSI.green}ALTCHA ✓`);
        } catch {
            this.status.log(`${UI.ANSI.yellow}ALTCHA not verified`);
        }
    }

    /**
     * @param {number} deadline
     * @param {AbortSignal} signal
     */
    async _waitForTurnstile(deadline, signal) {
        this.status.log(`${UI.ANSI.dim}Solving Turnstile…`);
        try {
            await abortRace(
                this.page.waitForFunction(
                    () => {
                        const el = document.querySelector('input[name="cf-turnstile-response"]');
                        return el && el.value.length > 0;
                    },
                    { timeout: Math.max(0, deadline - Date.now()), polling: 500 },
                ),
                signal,
            );
            this.status.log(`${UI.ANSI.green}Turnstile ✓`);
        } catch {
            this.status.log(`${UI.ANSI.yellow}Turnstile not detected`);
        }
    }
}

// Interstellar
// TMDB: 157336
// IMDB: tt0816692
// new MovieScraper({ tmdb: '157336' }).init();
// new MovieScraper({ imdb: 'tt0816692' }).init();
// new MovieScraper({ search_title: 'Iron Man 3' }).init();
// new MovieScraper({ search_title: 'Age of Ultron' }).init();

// Doctor Who
// TMDB: 57243.    S10E1:
// IMDB: tt0436992 S10E1: tt5848216
// new TvScraper({ tmdb: '57243', seasons: { 10: [1, 2, 3, 4, 5, 6, 7, 8, 9] } }).init();
// new TvScraper({ imdb: 'tt5848216' }).init();
// new TvScraper({ search_title: 'Doctor Who' }).init();

// new TvScraper({ tmdb: '60625' }).init();
