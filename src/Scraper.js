import { fetch, ProxyAgent } from 'undici';
import Browser, { AD_BLOCKLIST } from './Browser.js';
import UI from './UI.js';
import TMDB from './TMDB.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dispatcher = new ProxyAgent('socks5://127.0.0.1:9050');
/**
 * Stream hosts in descending preference order.
 * The sniffer captures any request URL that contains one of these strings.
 */
const PRIORITY = ['voe.sx', 'veev.to', 'filemoon.to', 'streamtape.com', 'doodstream.com', 'mp4upload.com'];

function extractLinks(html) {
    const escapedLinks = PRIORITY.map((link) => link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const regex = new RegExp(`https?:\\/\\/(?:www\\.)?(?:${escapedLinks.join('|')})(?:[\\/?#][^\\s"'<>]*)?`, 'gi');
    return [...new Set(html.match(regex) ?? [])];
}
/**
 * Build a URL-safe slug from a display title.
 *
 * @param {string} name
 * @returns {string}
 */
const makeSlug = (name) =>
    name
        .toLowerCase()
        .replace(/'/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

/* ─────────────────────────────────────────────
   MovieScraper
───────────────────────────────────────────── */

export class MovieScraper {
    constructor() {
        /** @type {InstanceType<typeof import('./UI.js').default['Status']> | null} */
        this.status = null;
    }

    /* ── Private helpers ── */

    /**
     * Fetch the HTML of a URL through the Tor proxy.
     *
     * @param {string} url
     * @returns {Promise<string | null>}  `null` on network error or non-2xx status.
     */
    async _fetchHtml(url) {
        try {
            const res = await fetch(url, { dispatcher });
            if (!res.ok) return null;
            return await res.text();
        } catch {
            return null;
        }
    }

    /**
     * Fetch a movie page and extract stream links from the HTML.
     *
     * @param {string} url
     * @param {string} label  Human-readable label for log messages.
     * @returns {Promise<string[]>}
     */
    async _extractStreamsFromPage(url, label) {
        this.status?.log(`${UI.DIM}Fetching ${label}…${UI.R}`);
        const html = await this._fetchHtml(url);

        if (!html) {
            this.status?.log(`${UI.YELLOW}✗ No page returned${UI.R}`);
            return [];
        }

        const links = extractLinks(html);

        if (links.length) {
            this.status?.log(`${UI.GREEN}${links.length} link(s) found${UI.R}`);
        } else {
            this.status?.log(`${UI.YELLOW}No links on page${UI.R}`);
        }

        return links;
    }

    /**
     * Search filmpalast.to and return matched results.
     *
     * @param {string} query
     * @returns {Promise<Array<{ href: string, title: string }>>}
     */
    async _search(query) {
        const url = `https://filmpalast.to/search/title/${encodeURIComponent(query)}`;
        this.status?.log(`${UI.DIM}Search → ${url}${UI.R}`);

        const html = await this._fetchHtml(url);
        if (!html) return [];

        const re = /<a\s+(?=[^>]*href=["']([^"']+)["'])(?=[^>]*title=["']([^"']+)["'])[^>]*>/gi;

        const results = [];
        const seen = new Set();
        let m;

        while ((m = re.exec(html)) !== null) {
            const href = m[1].replace(/^\/\//, 'https://');
            const title = m[2];
            if (!href.includes('filmpalast.to/stream/') || seen.has(href)) continue;
            seen.add(href);
            results.push({ href, title });
        }

        return results;
    }

    /**
     * Pick the best search result for a movie, or `null` if none is obvious.
     *
     * @param {Array<{ href: string, title: string }>} results
     * @param {{ title: string, germanTitle?: string, year?: string | number }} movie
     * @returns {{ href: string, title: string } | null}
     */
    _pickBestResult(results, movie) {
        const target = (movie.germanTitle || movie.title).toLowerCase();
        const year = movie.year?.toString();

        return (
            results.find((r) => r.title.toLowerCase() === target) ??
            results.find((r) => r.title.toLowerCase().includes(target) || target.includes(r.title.toLowerCase())) ??
            (year ? results.find((r) => r.title.includes(`(${year})`)) : null) ??
            null
        );
    }

    /**
     * Scrape stream links for one or more movies.
     *
     * @param {Array<{ title: string, germanTitle?: string, year?: string | number }>} movies
     * @returns {Promise<Array<{ movie: string, links: string[] }>>}
     */
    async scrape(movies, query) {
        // https://moviedream.cx/film/0800080/deutsch
        const results = [];

        for (const movie of movies) {
            const label = `${movie.title}${movie.year ? ` (${movie.year})` : ''}`;

            this.status = UI.Status(UI.BRIGHT, UI.PRIMARY, '🎬 Scraping ', UI.R, label);

            // 1. Resolve IMDB id and build URLs concurrently.
            const slug = makeSlug(movie.germanTitle || movie.title);
            const directUrl = `https://filmpalast.to/stream/${slug}`;

            this.status.log(`${UI.DIM}Resolving IMDB id…${UI.R}`);
            const imdbRaw = await TMDB.getMovieImdb(movie.id);
            const imdbId = imdbRaw?.replace(/^tt/, '');
            const moviedreamUrl = imdbId ? `https://moviedream.cx/film/${imdbId}/deutsch` : null;

            this.status.log(`${UI.DIM}→ Filmpalast: ${directUrl}${UI.R}`);
            if (moviedreamUrl) this.status.log(`${UI.DIM}→ Moviedream:  ${moviedreamUrl}${UI.R}`);

            // 2. Fetch both sources in parallel.
            const [filmpalastLinks, moviedreamLinks] = await Promise.all([
                this._extractStreamsFromPage(directUrl, 'Filmpalast'),
                moviedreamUrl ? this._extractStreamsFromPage(moviedreamUrl, 'Moviedream') : Promise.resolve([]),
            ]);

            let streamLinks = [...new Set([...filmpalastLinks, ...moviedreamLinks])];

            // 3. Fall back to search when the direct page has no links.
            if (streamLinks.length === 0) {
                this.status.log(`${UI.YELLOW}No links on direct page – searching…${UI.R}`);

                const searchTerms = [movie.germanTitle || movie.title, ...(query && query !== (movie.germanTitle || movie.title) ? [query] : [])];

                let chosen = null;

                for (const term of searchTerms) {
                    this.status.log(`${UI.DIM}Trying search term: "${term}"${UI.R}`);
                    const searchResults = await this._search(term);

                    if (searchResults.length === 0) {
                        this.status.log(`${UI.YELLOW}No results for "${term}"${UI.R}`);
                        continue;
                    }

                    chosen = this._pickBestResult(searchResults, movie);

                    if (!chosen) {
                        if (searchResults.length === 1) {
                            chosen = searchResults[0];
                            this.status.log(`${UI.DIM}Auto-selected only result: "${chosen.title}"${UI.R}`);
                        } else {
                            this.status.done(false, '');
                            const selection = await UI.menu(searchResults, (r) => r.title, `Multiple results for "${label}". Which film do you mean?`);
                            chosen = selection[0] ?? null;
                        }
                    }

                    if (chosen) break;
                }

                if (!chosen) {
                    this.status.done(false, UI.RED, 'No result found');
                    results.push({ movie: label, links: [] });
                    this.status = null;
                    continue;
                }

                this.status.log(`${UI.DIM}→ Chosen: ${chosen.title}${UI.R}`);
                streamLinks = await this._extractStreamsFromPage(chosen.href, label);
            }

            if (streamLinks.length) {
                this.status.done(true, '');
                UI.moveUp(1);
                for (const [i, link] of streamLinks.entries()) {
                    const isLast = i === streamLinks.length - 1;
                    UI.println(UI.DIM, isLast ? '└─ ' : '├─ ', UI.R, UI.SECONDARY, link);
                }
            } else {
                this.status.done(false, UI.RED, 'No stream links found');
            }

            results.push({ movie: label, links: streamLinks });
            this.status = null;
        }

        UI.println();
        return results;
    }
}

/* ─────────────────────────────────────────────
   TvScraper
───────────────────────────────────────────── */

/**
 * @typedef {{ id: number, name: string, episode_number: number, season: number }} Episode
 */

export class TvScraper extends Browser {
    constructor() {
        super();
        /** @type {InstanceType<typeof import('./UI.js').default['Status']> | null} */
        this.status = null;
    }

    /* ── Private helpers ── */

    /** Attach a network sniffer and return a handle. */
    _collectStreamLinks() {
        const found = new Map();

        const handler = (req) => {
            const url = req.url();
            if (PRIORITY.some((host) => url.includes(host))) found.set(url, true);
        };

        this.page.on('request', handler);

        return {
            stop: () => this.page.off('request', handler),
            links: () => [...found.keys()],
        };
    }

    /**
     * Solve an ALTCHA widget if it appears before `deadline`.
     *
     * @param {number} deadline   Absolute timestamp (ms).
     * @param {AbortSignal} signal
     */
    async _solveAltcha(deadline, signal) {
        const sel = 'altcha-widget input[type="checkbox"]';
        const remaining = () => Math.max(0, deadline - Date.now());

        try {
            await this.page.waitForSelector(sel, { timeout: remaining() });
        } catch {
            this.status?.log(`${UI.DIM}ALTCHA not required${UI.R}`);
            return;
        }

        if (signal.aborted) return;

        this.status?.log(`${UI.YELLOW}Solving ALTCHA…${UI.R}`);

        await this.page.evaluate((s) => {
            document.querySelector(s)?.scrollIntoView({ block: 'center' });
        }, sel);

        await sleep(1_000);

        if (signal.aborted) return;

        const box = await this.page.$(sel);
        await box?.click();

        try {
            await this.page.waitForFunction(() => document.querySelector('altcha-widget .altcha')?.dataset.state === 'verified', { timeout: remaining(), polling: 400 });
            if (!signal.aborted) this.status?.log(`${UI.GREEN}ALTCHA ✓${UI.R}`);
        } catch {
            this.status?.log(`${UI.YELLOW}ALTCHA not verified${UI.R}`);
        }
    }

    /**
     * Wait for Cloudflare Turnstile to complete before `deadline`.
     *
     * @param {number} deadline
     */
    async _waitForTurnstile(deadline) {
        this.status?.log(`${UI.DIM}Waiting for Turnstile…${UI.R}`);
        try {
            await this.page.waitForFunction(
                () => {
                    const el = document.querySelector('input[name="cf-turnstile-response"]');
                    return el && el.value.length > 0;
                },
                { timeout: Math.max(0, deadline - Date.now()), polling: 500 },
            );
            this.status?.log(`${UI.GREEN}Turnstile ✓${UI.R}`);
        } catch {
            this.status?.log(`${UI.YELLOW}Turnstile not detected${UI.R}`);
        }
    }

    /**
     * Dismiss the player-prepare modal (handles ALTCHA + Turnstile + submit).
     *
     * @param {{ timeout?: number, signal: AbortSignal }} options
     * @returns {Promise<boolean>}  `true` if the modal was handled successfully.
     */
    async resolvePlayerModal({ timeout = 60_000, signal }) {
        try {
            await this.page.waitForSelector('#playerPrepareModal', {
                visible: true,
                timeout: 8_000,
            });
        } catch {
            return true; // Modal not present – nothing to do.
        }

        if (signal.aborted) return false;

        this.status?.log(`${UI.DIM}Modal detected${UI.R}`);
        const deadline = Date.now() + timeout;

        // ALTCHA
        const altchaVisible = await this.page.evaluate(() => {
            const el = document.querySelector('#player-prepare-altcha');
            return el && el.style.display !== 'none' && el.offsetParent !== null;
        });

        if (altchaVisible) {
            await this._solveAltcha(deadline, signal);
        } else {
            this.status?.log(`${UI.DIM}ALTCHA not required${UI.R}`);
        }

        if (signal.aborted) return false;

        // Turnstile
        const turnstileDone = await this.page.evaluate(() => {
            const el = document.querySelector('input[name="cf-turnstile-response"]');
            return el && el.value.length > 0;
        });

        if (!turnstileDone) {
            await this._waitForTurnstile(deadline);
        } else {
            this.status?.log(`${UI.GREEN}Turnstile ✓${UI.R}`);
        }

        if (signal.aborted) return false;

        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            this.status?.log(`${UI.RED}✗ Captcha timeout${UI.R}`);
            return false;
        }

        try {
            await this.page.waitForSelector('#player-prepare-form button[type="submit"]', { visible: true, timeout: remaining });
            if (signal.aborted) return false;
            await this.page.click('#player-prepare-form button[type="submit"]');
            this.status?.log(`${UI.GREEN}Modal submitted ✓${UI.R}`);
        } catch {
            this.status?.log(`${UI.DIM}No submit button – continuing${UI.R}`);
        }

        return true;
    }

    /**
     * Capture stream links, running the modal resolver in parallel.
     *
     * @param {{ stop: () => void, links: () => string[] }} sniffer
     * @returns {Promise<string[]>}
     */
    async _captureStreams(sniffer) {
        const TOTAL_TIMEOUT = 15_000;
        const POLL = 200;

        const controller = new AbortController();

        this.status?.log(`${UI.DIM}Waiting for stream links…${UI.R}`);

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
     * Search s.to and let the user pick the right show.
     *
     * @param {string} query
     * @returns {Promise<{ title: string, slug: string } | null>}
     */
    async _search(query) {
        const url = `https://s.to/suche?term=${encodeURIComponent(query)}&tab=shows`;
        UI.println(UI.DIM, `│ Search → ${url}`);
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
            UI.println(UI.RED, '│ ✗ No search results');
            return null;
        }

        const chosen = await UI.menu(results, (o) => o.title, `Which show do you mean? ${UI.DIM}(${results.length} results)`);

        return chosen.length ? { title: chosen[0].title, slug: chosen[0].slug } : null;
    }

    /**
     * Scrape stream links for every episode in `show`.
     *
     * @param {{
     *   name: string,
     *   first_air_date?: string,
     *   episodes: Episode[],
     * }} show
     * @returns {Promise<Array<{
     *   season: number,
     *   episode: number,
     *   url: string,
     *   status: 'ok' | '404',
     *   links?: string[],
     * }>>}
     */
    async scrape(show) {
        const year = show.first_air_date?.slice(0, 4) ?? '';

        // ── Setup phase ──────────────────────────────────────────
        const setupStatus = UI.Status(UI.BRIGHT, UI.PRIMARY, 'Scraping ', UI.R, show.name, ...(year ? [UI.DIM, ` (${year})`, UI.R] : []));

        setupStatus.log(UI.DIM, 'Starting browser…');
        await this.init();
        setupStatus.replace(UI.GREEN, '✓ Browser ready');

        let slug = makeSlug(show.name);
        const probe = show.episodes[0];
        const probeUrl = `https://s.to/serie/${slug}/staffel-${probe.season}/episode-${probe.episode_number}`;

        setupStatus.log(UI.DIM, `Probe → ${probeUrl}`);
        const probeOk = await this.goto(probeUrl);

        if (!probeOk) {
            setupStatus.log(UI.YELLOW, 'Direct URL not found – searching…');
            const picked = await this._search(show.name);

            if (!picked) {
                setupStatus.log(UI.RED, '✗ No result – aborting.');
                setupStatus.done(false, UI.RED, 'Setup failed');
                return [];
            }

            slug = picked.slug;
            setupStatus.log(UI.GREEN, `✓ Slug: ${slug}`);
        } else {
            setupStatus.log(UI.GREEN, `✓ Slug: ${slug}`);
        }

        setupStatus.done(true, '');

        // ── Episode phase ────────────────────────────────────────
        const results = [];
        const total = show.episodes.length;

        for (const [idx, ep] of show.episodes.entries()) {
            const pad = (n) => String(n).padStart(2, '0');
            const label = `S${pad(ep.season)}E${pad(ep.episode_number)}`;
            const url = `https://s.to/serie/${slug}/staffel-${ep.season}/episode-${ep.episode_number}`;

            this.status = UI.Status(UI.BRIGHT, UI.PRIMARY, label, UI.R, UI.DIM, ` [${idx + 1}/${total}] `, UI.R, ep.name);

            this.status.log(`${UI.DIM}➜ ${url}`);
            this.status.log(`${UI.DIM}Loading page…`);

            const sniffer = this._collectStreamLinks();

            try {
                const found = await this.goto(url);

                if (!found) {
                    this.status.log(`${UI.RED}✗ 404 – page not found`);
                    this.status.done(false, UI.RED, 'Failed');
                    results.push({ season: ep.season, episode: ep.episode_number, url, status: '404' });
                    continue;
                }

                this.status.log(`${UI.DIM}Waiting for stream links…`);
                const links = await this._captureStreams(sniffer);
                const firstLink = links[0] ?? `${UI.RED}✗ no link found`;

                this.status.cleanup();
                UI.println(UI.GREEN, '✔ ', UI.PRIMARY, label, ' ', UI.SECONDARY, firstLink, '  ', UI.R, ep.name);

                results.push({ season: ep.season, episode: ep.episode_number, url, status: 'ok', links });
            } finally {
                // Always stop the listener – prevents cross-episode request pollution.
                sniffer.stop();
                this.status = null;
            }
        }

        UI.println();
        await this.minimize();
        return results;
    }
}
