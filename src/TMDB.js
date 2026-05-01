/**
 * @typedef {Object} TMDBMovie
 * @property {number} id
 * @property {string} imdb_id
 * @property {string} title
 * @property {string} [release_date]
 * @property {number} vote_average
 */

/**
 * @typedef {Object} TMDBTv
 * @property {number} id
 * @property {string} imdb_id
 * @property {string} name
 * @property {string} [first_air_date]
 * @property {number} vote_average
 * @property {number} number_of_episodes
 * @property {number} number_of_seasons
 * @property {string} original_name
 * @property {TMDBSeason} seasons
 * @property {{ imdb_id: string }} external_ids
 */

/**
 * @typedef {Object} TMDBRes
 * @property {any[]} [results]
 * @property {TMDBMovie[]} [movie_results]
 * @property {TMDBEpisode[]} [tv_episode_results]
 * @property {TMDBSeason[]} [tv_season_results]
 * @property {TMDBTv[]} [tv_results]
 */

/**
 * @typedef {Object} TMDBIds
 * @property {number} id
 * @property {string} imdb_id
 * @property {string|null} wikidata_id
 * @property {string|null} facebook_id
 * @property {string|null} instagram_id
 * @property {string|null} twitter_id
 */

/**
 * @typedef {Object} TMDBSeason
 * @property {number} id
 * @property {string} imdb_id
 * @property {number} season_number
 * @property {string} name
 * @property {number} episode_count
 * @property {string} [air_date]
 */

/**
 * @typedef {Object} TMDBEpisode
 * @property {number} id
 * @property {number} show_id
 * @property {string} name
 * @property {number} episode_number
 * @property {number} season_number
 * @property {string|null} air_date
 * @property {number} vote_average
 */

export default class TMDB {
    static BASE_URL = 'https://api.themoviedb.org/3';
    static API_KEY = 'db55323b8d3e4154498498a75642b381'; // Don't worry, this isn't my api key. I also just found that on a public repo. So feel free to use it :-D

    /**
     * @param {string} path
     * @param {string} [lang]
     * @returns {Promise<any>}
     */
    static async fetch(path, lang = 'de-DE') {
        path = path.startsWith('/') ? path : `/${path}`;
        const url = `${TMDB.BASE_URL}${path}${path.includes('?') ? '&' : '?'}api_key=${TMDB.API_KEY}&language=${lang}`;
        const res = await fetch(url);
        if (!res.ok) {
            throw new Error(`TMDB ${res.status}: ${res.statusText} — ${url}`);
        }
        return res.json();
    }

    /**
     * @param {number} tmdb
     * @param {'tv'|'movie'} type
     * @returns {Promise<string>}
     */
    static async getIMDB(tmdb, type) {
        try {
            const data = await TMDB.fetch(`/${type}/${tmdb}/external_ids`);
            return data?.imdb_id ?? '';
        } catch (error) {
            console.error('TMDB external_ids error:', error?.message);
            return '';
        }
    }

    /**
     * @param {string} query
     * @returns {Promise<TMDBMovie[]>}
     */
    static async searchMovie(query) {
        try {
            const data = await TMDB.fetch(`/search/movie?query=${encodeURIComponent(query)}`);
            return data?.results ?? [];
        } catch (error) {
            console.error('TMDB searchMovie error:', error?.message);
            return [];
        }
    }

    /**
     * @param {string} query
     * @returns {Promise<TMDBTv[]>}
     */
    static async searchTv(query) {
        try {
            const data = await TMDB.fetch(`/search/tv?query=${encodeURIComponent(query)}`);
            return data?.results ?? [];
        } catch (error) {
            console.error('TMDB searchTv error:', error?.message);
            return [];
        }
    }

    /**
     * @param {number|string} movieId
     * @returns {Promise<TMDBMovie|null>}
     */
    static async getMovie(movieId) {
        try {
            const data = await TMDB.fetch(`/movie/${movieId}`);
            return data ?? null;
        } catch (error) {
            console.error('TMDB getMovie error:', error?.message);
            return null;
        }
    }

    /**
     * @param {number} showId
     * @returns {Promise<TMDBSeason[]>}
     */
    static async getSeasons(showId) {
        try {
            const data = await TMDB.fetch(`/tv/${showId}`);
            return (data?.seasons ?? []).filter((s) => s.season_number > 0);
        } catch (error) {
            console.error('TMDB getSeasons error:', error?.message);
            return [];
        }
    }

    /**
     * @param {number} showId
     * @param {number} season
     * @returns {Promise<TMDBEpisode[]>}
     */
    static async getEpisodes(showId, season) {
        try {
            const data = await TMDB.fetch(`/tv/${showId}/season/${season}`);
            return data?.episodes ?? [];
        } catch (error) {
            console.error('TMDB getEpisodes error:', error?.message);
            return [];
        }
    }
}
