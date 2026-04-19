/* ---------------------------
   TMDB Class
---------------------------- */

const BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_KEY = 'db55323b8d3e4154498498a75642b381';
/**
 * Read the API key from the environment so it is never committed to source.
 * Set TMDB_API_KEY in your shell or a .env file loaded by your runner.
 */
function getApiKey() {
    const key = process.env.TMDB_API_KEY || TMDB_KEY;
    if (!key) {
        throw new Error('Missing TMDB_API_KEY environment variable. ' + 'Export it before running: export TMDB_API_KEY=your_key_here');
    }
    return key;
}

export async function tmdbFetch(path, lang = 'de-DE') {
    const apiKey = getApiKey();
    const url = `${BASE_URL}${path}${path.includes('?') ? '&' : '?'}api_key=${apiKey}&language=${lang}`;
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`TMDB ${res.status}: ${res.statusText} — ${url}`);
    }
    return res.json();
}

export default class TMDB {
    static async searchMovie(query) {
        try {
            const data = await tmdbFetch(`/search/movie?query=${encodeURIComponent(query)}&append_to_response=external_ids`);
            return data?.results ?? [];
        } catch (error) {
            console.error('TMDB searchMovie error:', error?.message);
            return [];
        }
    }
    static async getMovieImdb(movie_id) {
        try {
            const data = await tmdbFetch(`/movie/${movie_id}/external_ids`);
            return data.imdb_id ?? null
        } catch (error) {
            console.error('TMDB searchMovie error:', error?.message);
            return [];
        }
    }

    static async searchTv(query) {
        try {
            const data = await tmdbFetch(`/search/tv?query=${encodeURIComponent(query)}`, 'en-US');
            return data?.results ?? [];
        } catch (error) {
            console.error('TMDB searchTv error:', error?.message);
            return [];
        }
    }

    static async getSeasons(showId) {
        try {
            const data = await tmdbFetch(`/tv/${showId}?append_to_response=external_ids`);
            return (data?.seasons ?? []).filter((s) => s.season_number > 0);
        } catch (error) {
            console.error('TMDB getSeasons error:', error?.message);
            return [];
        }
    }

    static async getEpisodes(showId, season) {
        try {
            const data = await tmdbFetch(`/tv/${showId}/season/${season}`);
            return data?.episodes ?? [];
        } catch (error) {
            console.error('TMDB getEpisodes error:', error?.message);
            return [];
        }
    }
}
