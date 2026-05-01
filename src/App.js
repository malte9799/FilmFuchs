import UI from './ui.js';
import TMDB from './tmdb.js';
import tor from './tor.js';
import { MovieScraper, TvScraper } from './scraper.js';

class App {
    static banner = `
    ╔══════════════════════════════════════╗
    ║      FilmFuchs  ░  CLI  Scraper      ║
    ╚══════════════════════════════════════╝`;

    async run() {
        UI.primary(App.banner);
        await tor.init();

        while (true) {
            const options = [
                { id: 'tv', label: 'Serie', site: ' (s.to)' },
                { id: 'movie', label: 'Film', site: '  (filmpalast.to)' },
            ];

            UI()()
            const [result] = await UI.menu(options, (o) => `${o.label}${UI.ANSI._} ${UI.ANSI.dim}${o.site}`, 'Was willst du schauen?');

            if (result.id === 'movie') await App.Movie.run();
            if (result.id === 'tv') await App.TV.run();
        }
    }

    /* ─── Movie flow ──────────────────────────────────────────── */

    static Movie = {
        run: async () => {
            while (true) {
                const { tmdb, search_title } = await App.Movie.search();
                await new MovieScraper({ tmdb, search_title }).init();

                UI()();
                const options = [
                    { id: 'again', label: 'Anderen Film suchen' },
                    { id: 'back',  label: 'Zurück' },
                ];
                const [choice] = await UI.menu(options, (o) => o.label, 'Was jetzt?');
                if (choice.id === 'back') return;
            }
        },

        search: async () => {
            while (true) {
                const query = await UI.lineInput(`${UI.ANSI.primary}? ${UI.ANSI._}Suche eine Serie: `);
                if (!query) continue;

                UI.dim(`  Searching…`)();
                const results = await TMDB.searchMovie(query);
                UI.clear();
                UI.cursor.up(1);
                UI.clear();

                if (results.length === 0) {
                    UI.yellow('! ').red(`Kein Film namens '`)._(query).red(`' gefunden.`)();
                    continue;
                }

                const year = (s) => s.release_date?.split('-')[0] ?? '?';
                const [movie] = await UI.menu(results, (s) => `${s.title} ${UI.ANSI.dim}(${year(s)})${UI.ANSI._}`, 'Wähle einen Film:');

                return { tmdb: String(movie.id), search_title: movie.title };
            }
        },
    };

    /* ─── TV flow ─────────────────────────────────────────────── */

    static TV = {
        run: async () => {
            let lastShow = null;

            while (true) {
                let show;
                let seasons;

                if (lastShow) {
                    UI()();
                    const options = [
                        { id: 'same',  label: lastShow.name },
                        { id: 'other', label: 'Andere Serie suchen' },
                        { id: 'back',  label: 'Zurück' },
                    ];
                    const [choice] = await UI.menu(
                        options,
                        (o) =>
                            o.id === 'same'
                                ? `${UI.ANSI.dim}Gleiche Serie:${UI.ANSI._} ${UI.ANSI.primary}${o.label}`
                                : o.label,
                        'Was jetzt?',
                    );
                    if (choice.id === 'back') return;
                    if (choice.id === 'other') { lastShow = null; continue; }
                    show = lastShow;
                    seasons = await App.TV.selectSeasons(show);
                } else {
                    const result = await App.TV.search();
                    show = result.show;
                    seasons = result.seasons;
                }

                await new TvScraper({ tmdb: String(show.id), seasons }).init();
                lastShow = show;
            }
        },

        search: async () => {
            while (true) {
                const query = await UI.lineInput(`${UI.ANSI.primary}? ${UI.ANSI._}Suche eine Serie: `);
                if (!query) continue;

                UI.dim(`  Searching…`)();
                const results = await TMDB.searchTv(query);
                UI.clearLine();
                UI.cursor.up(1);
                UI.clearLine();

                if (results.length === 0) {
                    UI.primary('! ')._.red('Keine Serie namens ')._(query).red(' gefunden.');
                    continue;
                }

                const year = (s) => s.first_air_date?.split('-')[0] ?? '?';
                const [show] = await UI.menu(
                    results,
                    (s) => `${s.name}${UI.ANSI._} ${UI.ANSI.dim}(${year(s)})${UI.ANSI._}`,
                    `Wähle eine Serie: ${UI.ANSI.bold}${UI.ANSI.secondary}${query}`,
                );

                const seasons = await App.TV.selectSeasons(show);
                return { show, seasons };
            }
        },

        /**
         * @param {any} show
         */
        selectSeasons: async (show) => {
            UI.dim('  Lade Staffeln…');
            const seasons = await TMDB.getSeasons(show.id);
            UI.clearLine();

            if (seasons.length === 0) {
                UI.red('  Keine Staffeln gefunden.');
                process.exit(1);
            }

            const selected = await UI.menu(seasons, (s) => `${s.name} ${UI.ANSI.dim}(${s.episode_count} Folgen)${UI.ANSI._}`, 'Staffeln auswählen', { multi: true });

            const seasonNumbers = selected.map((s) => s.season_number);
            const episodeMap = await App.TV.selectEpisodes(show, seasonNumbers);
            return episodeMap;
        },

        /**
         * @param {any} show
         * @param {number[]} seasonNumbers
         */
        selectEpisodes: async (show, seasonNumbers) => {
            UI.dim('  Lade Folden (')(seasonNumbers.length)(' Staffel')(seasonNumbers.length > 1 ? 'n' : '')('…')();

            const seasonEpisodes = await Promise.all(
                seasonNumbers.map(async (season) => {
                    const eps = await TMDB.getEpisodes(show.id, season);
                    return { season, eps };
                }),
            );

            UI.clearLine();

            const allEpisodes = seasonEpisodes.flatMap(({ season, eps }) => eps.map((e) => ({ ...e, season })));

            if (allEpisodes.length === 0) {
                UI.red('  Keine Folgen gefunden.')();
                process.exit(1);
            }

            const SELECT_ALL = { _selectAll: true, season: -1, episode_number: -1, name: '__ALL__' };
            const items = [SELECT_ALL, ...allEpisodes];

            const selected = await UI.menu(
                items,
                (e) => {
                    if (e._selectAll) {
                        return `${UI.ANSI.primary}✦ Alle auswählen${UI.ANSI._} ${UI.ANSI.dim}(${allEpisodes.length} Folgen)${UI.ANSI._}`;
                    }
                    const pad = (n) => String(n).padStart(2, '0');
                    const code = `S${pad(e.season)}E${pad(e.episode_number)}`;
                    return `${UI.ANSI.dim}${code}${UI.ANSI._}  ${e.name}${UI.ANSI._}`;
                },
                'Folgen auswählen',
                { multi: true },
            );

            const resolved = selected.some((e) => e._selectAll) ? allEpisodes : selected;

            // Build { seasonNum: [episodeNum, ...] } map expected by TvScraper
            return resolved.reduce((map, e) => {
                (map[e.season] ??= []).push(e.episode_number);
                return map;
            }, {});
        },
    };
}

new App()
    .run()
    .catch((err) => {
        if (!err.message) return;
        UI().red('Fatal error: ')(err.message)();
        if (err.stack) UI.red('Stack:')()(err.stack)();
    })
    .finally(async () => {
        UI.green('Bye');
    });
