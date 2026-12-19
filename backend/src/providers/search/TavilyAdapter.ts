import type { SearchProvider, SearchResult } from './SearchProvider.js';

const MAX_SNIPPET_CHARS = 600;
const TIMEOUT_MS = 5000;

export class TavilyAdapter implements SearchProvider {
  readonly name = 'tavily';

  async search(query: string, maxResults = 4): Promise<SearchResult[]> {
    const apiKey = process.env.TAVILY_API_KEY?.trim();
    if (!apiKey) {
      return [];
    }

    try {
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          api_key: apiKey,
          query,
          search_depth: 'basic',
          max_results: maxResults,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      if (!res.ok) {
        console.warn(`[TavilyAdapter] Search failed with status ${res.status}`);
        return [];
      }

      const data = (await res.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string }>;
      };

      return (data.results ?? [])
        .filter((r) => r.title && r.url)
        .map((r) => ({
          title: (r.title ?? '').trim(),
          url: (r.url ?? '').trim(),
          content: (r.content ?? '').trim().slice(0, MAX_SNIPPET_CHARS),
        }));
    } catch (err) {
      console.warn('[TavilyAdapter] Search timed out or errored:', err);
      return [];
    }
  }
}
