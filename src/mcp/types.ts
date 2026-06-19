export interface SoofiArticleMatch {
  title: string;
  sourceUri: string;
  rawScore: number;
  score: number; // 0-100 normalized
  excerpt: string;
  contentType: string;
  segmentType: string;
}

export interface McpQueryResult {
  articles: SoofiArticleMatch[];
  queryText: string;
}
