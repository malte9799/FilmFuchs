import UI from './UI.js';
import TorService from './TorService.js';
import TMDB from './TMDB.js';
import Browser from './Browser.js';
import { MovieScraper, TvScraper } from './scraper.js';

/* ---------------------------
   App
---------------------------- */

class App {
    static banner = `
    ╔══════════════════════════════════════╗
    ║      FilmFuchs  ░  CLI  Scraper      ║
    ╚══════════════════════════════════════╝`;

    async run() {
        UI.println(UI.PRIMARY, App.banner);

        await TorService.init();

        while (true) {
            const options = [
                { id: 'tv', label: 'Serie', site: ' (s.to)' },
                { id: 'movie', label: 'Film', site: '  (filmpalast.to)' },
            ];

            const [result] = await UI.menu(options, (o) => `${o.label}${UI.R} ${UI.DIM}${o.site}`, 'Was willst du schauen?');

            if (result.id === 'tv') {
                const { show, query } = await App.TV.search();
                if (!show) continue;

                const seasons = await App.TV.selectSeasons(show);
                const episodes = await App.TV.selectEpisodes(show, seasons);

                await new TvScraper().scrape({ ...show, episodes });
            }

            if (result.id === 'movie') {
                const { movies, query } = await App.Movie.search();
                await new MovieScraper().scrape(movies, query);
            }
        }
    }

    /* ─── Movie flow ──────────────────────────────────────────── */

    static Movie = {
        search: async () => {
            while (true) {
                const query = await UI.lineInput(`${UI.BRIGHT}${UI.PRIMARY}? ${UI.R}Suche einen Film: `);
                if (!query) continue;

                UI.print(`  ${UI.DIM}Searching…${UI.R}`);
                const results = await TMDB.searchMovie(query);
                UI.clearLine();
                UI.moveUp(1);
                UI.clearLine();

                if (results.length === 0) {
                    UI.println(UI.YELLOW, '! ', UI.RED, `Kein Film namens '`, UI.R, query, UI.RED, `' gefunden.`, UI.R);
                    continue;
                }

                const year = (s)=> s.release_date.split('-')[0] ?? '?'
                const movies = await UI.menu(results, (s) => `${UI.BRIGHT}${s.title}${UI.R} ${UI.DIM}(${year(s)})${UI.R}`, 'Wähle einen Film:', { multi: true });

                return { query, movies };
            }
        },
    };

    /* ─── TV flow ─────────────────────────────────────────────── */

    static TV = {
        search: async () => {
            while (true) {
                const query = await UI.lineInput(`${UI.BRIGHT}${UI.PRIMARY}? ${UI.R}Suche eine Serie: `);
                if (!query) continue;

                UI.print(`  ${UI.DIM}Searching…${UI.R}`);
                const results = await TMDB.searchTv(query);
                UI.clearLine();
                UI.moveUp(1);
                UI.clearLine();

                if (results.length === 0) {
                    UI.println(UI.BRIGHT, UI.PRIMARY, '! ', UI.R, UI.RED, `Keine Serie namens `, UI.R, query, UI.RED, ' gefunden.');
                    continue;
                }

                const year = (s) => s.first_air_date.split('-')[0] ?? '?'
                const [show] = await UI.menu(results, (s) => `${UI.BRIGHT}${s.name}${UI.R} ${UI.DIM}(${year(s)})${UI.R}`, `Wähle eine Serie: ${UI.BOLD}${UI.SECONDARY}${query}`);

                return { query, show };
            }
        },

        selectSeasons: async (show) => {
            UI.print(`  ${UI.DIM}Lade Staffeln…${UI.R}`);
            const seasons = await TMDB.getSeasons(show.id);
            UI.clearLine();

            if (seasons.length === 0) {
                UI.println(`  ${UI.RED}Keine Staffeln gefunden.${UI.R}`);
                process.exit(1);
            }

            const selected = await UI.menu(seasons, (s) => `${UI.BRIGHT}${s.name}${UI.R} ${UI.DIM}(${s.episode_count} Folgen)${UI.R}`, 'Staffeln auswählen', { multi: true });

            return selected.map((s) => s.season_number);
        },

        selectEpisodes: async (show, seasons) => {
            UI.print(`  ${UI.DIM}Lade Folgen (${seasons.length} Staffel${seasons.length > 1 ? 'n' : ''})…${UI.R}`);

            const seasonEpisodes = await Promise.all(
                seasons.map(async (season) => {
                    const eps = await TMDB.getEpisodes(show.id, season);
                    return eps.map((e) => ({
                        id: e.id,
                        name: e.name,
                        episode_number: e.episode_number,
                        season, // normalised field name
                    }));
                }),
            );

            UI.clearLine();

            const allEpisodes = seasonEpisodes.flat();

            if (allEpisodes.length === 0) {
                UI.println(`  ${UI.RED}Keine Folgen gefunden.${UI.R}`);
                process.exit(1);
            }

            const SELECT_ALL = {
                id: -1,
                name: '__ALL__',
                episode_number: -1,
                season: -1,
            };

            const items = [SELECT_ALL, ...allEpisodes];

            const selected = await UI.menu(
                items,
                (e) => {
                    if (e.name === '__ALL__') {
                        return `${UI.BRIGHT}${UI.PRIMARY}✦ Alle auswählen${UI.R} ` + `${UI.DIM}(${allEpisodes.length} Folgen)${UI.R}`;
                    }
                    const pad = (n) => String(n).padStart(2, '0');
                    const code = `S${pad(e.season)}E${pad(e.episode_number)}`;
                    return `${UI.DIM}${code}${UI.R}  ${UI.BRIGHT}${e.name}${UI.R}`;
                },
                'Folgen auswählen',
                { multi: true },
            );

            if (selected.some((e) => e.name === '__ALL__')) {
                return allEpisodes;
            }

            return selected.filter((e) => e.name !== '__ALL__');
        },
    };
}

/* ---------------------------
   Bootstrap
---------------------------- */

new App()
    .run()
    .catch((err) => {
        UI.println(`\n${UI.RED}Fatal error: ${err.message}`);
        if (err.stack) UI.println(UI.RED, UI.BRIGHT, 'Stack:\n', err.stack);
    })
    .finally(async () => {
        await new Browser().close();
        UI.println(UI.GREEN, 'Bye');
    });
