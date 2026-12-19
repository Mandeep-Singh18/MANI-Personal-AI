export interface SearchResult {
  title: string;
  url: string;
  content: string;
}

/**
 * Contract for web research adapters used by the Learning Agent.
 */
export interface SearchProvider {
  readonly name: string;
  search(query: string, maxResults?: number): Promise<SearchResult[]>;
}
