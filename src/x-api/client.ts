import type { ParsedPost } from "./types.js";
import type { WatchAuthor } from "../config/schemas.js";
import { logger } from "../utils/logger.js";

/**
 * Mock X API client that returns realistic synthetic posts.
 * Swap this for a real X API v2 client by implementing the same interface.
 */

const MOCK_POSTS: Record<string, ParsedPost[]> = {
  // Posts attributed to specific authors will be generated dynamically
};

function generateMockPosts(author: WatchAuthor): ParsedPost[] {
  const now = new Date();
  const baseId = Date.now().toString();

  const posts: ParsedPost[] = [
    {
      statusId: `${baseId}001`,
      sourceUri: `https://x.com/${author.handle}/status/${baseId}001`,
      text: `The future of property intelligence isn't just about data aggregation — it's about creating verifiable, composable records that any agent can query. We're seeing the early signs of this with on-chain property registries.`,
      header: "",
      date: now.toISOString(),
      contentType: "post",
      interaction: { type: "original" },
      authorHandle: author.handle,
      authorName: author.author,
    },
    {
      statusId: `${baseId}002`,
      sourceUri: `https://x.com/${author.handle}/status/${baseId}002`,
      text: `Interesting thread on agentic workflows. The gap between AI experimentation and operational AI is massive. Most enterprises are stuck in the "cool demo" phase without a path to production governance.`,
      header: "",
      date: new Date(now.getTime() - 3600000).toISOString(),
      contentType: "post",
      interaction: { type: "original" },
      authorHandle: author.handle,
      authorName: author.author,
    },
    {
      statusId: `${baseId}003`,
      sourceUri: `https://x.com/${author.handle}/status/${baseId}003`,
      text: `@ssafavi Great point about hybrid teams. The challenge is that most orgs design agent roles around existing job descriptions rather than rethinking the work itself.`,
      header: "",
      date: new Date(now.getTime() - 7200000).toISOString(),
      contentType: "post",
      interaction: {
        type: "reply",
        parentStatusId: "9999999999999",
        replyTargetHandle: "ssafavi",
      },
      authorHandle: author.handle,
      authorName: author.author,
      referencedPost: {
        statusId: "9999999999999",
        sourceUri: "https://x.com/ssafavi/status/9999999999999",
        text: "Human-agent hybrid teams require fundamentally different governance than traditional org structures. The work design has to come first, then the roles.",
        header: "",
        date: new Date(now.getTime() - 10800000).toISOString(),
        contentType: "post",
        interaction: { type: "original" },
        authorHandle: "ssafavi",
        authorName: "Soofi Safavi",
      },
    },
  ];

  return posts;
}

export interface XClient {
  fetchNewPosts(
    author: WatchAuthor,
    sinceStatusId?: string
  ): Promise<ParsedPost[]>;
}

export class MockXClient implements XClient {
  async fetchNewPosts(
    author: WatchAuthor,
    sinceStatusId?: string
  ): Promise<ParsedPost[]> {
    logger.info(
      { handle: author.handle, sinceStatusId },
      `[MockX] Fetching posts for @${author.handle}`
    );

    const posts = generateMockPosts(author);

    // Filter by sinceStatusId if provided
    if (sinceStatusId) {
      const filtered = posts.filter(
        (p) => BigInt(p.statusId) > BigInt(sinceStatusId)
      );
      logger.info(
        { handle: author.handle, total: posts.length, new: filtered.length },
        `[MockX] Found ${filtered.length} new posts`
      );
      return filtered;
    }

    logger.info(
      { handle: author.handle, count: posts.length },
      `[MockX] Found ${posts.length} posts`
    );
    return posts;
  }
}

export class RealXClient implements XClient {
  private bearerToken: string;
  private userIdCache = new Map<string, string>();

  constructor(bearerToken: string) {
    this.bearerToken = bearerToken;
  }

  private async xFetch(url: string) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.bearerToken}` },
    });
    if (!res.ok) {
      throw new Error(`X API error ${res.status}: ${await res.text()}`);
    }
    return res.json();
  }

  private async resolveUserId(handle: string): Promise<string> {
    const cached = this.userIdCache.get(handle);
    if (cached) return cached;

    const data = await this.xFetch(
      `https://api.x.com/2/users/by/username/${handle}`
    );
    const id = data.data.id as string;
    this.userIdCache.set(handle, id);
    return id;
  }

  async fetchNewPosts(
    author: WatchAuthor,
    sinceStatusId?: string
  ): Promise<ParsedPost[]> {
    const userId = await this.resolveUserId(author.handle);
    const params = new URLSearchParams({
      "tweet.fields": "id,text,created_at,referenced_tweets,conversation_id",
      max_results: "20",
    });
    if (sinceStatusId) params.set("since_id", sinceStatusId);

    const data = await this.xFetch(
      `https://api.x.com/2/users/${userId}/tweets?${params}`
    );

    if (!data.data) return [];

    const posts: ParsedPost[] = [];

    for (const tweet of data.data as any[]) {
      const refTweet = tweet.referenced_tweets?.[0];
      const interaction: ParsedPost["interaction"] = refTweet
        ? {
            type: refTweet.type === "replied_to" ? "reply" : refTweet.type === "quoted" ? "quote" : "unknown",
            parentStatusId: refTweet.id,
          }
        : { type: "original" };

      const post: ParsedPost = {
        statusId: tweet.id,
        sourceUri: `https://x.com/${author.handle}/status/${tweet.id}`,
        text: tweet.text,
        header: "",
        date: tweet.created_at,
        contentType: "post" as const,
        interaction,
        authorHandle: author.handle,
        authorName: author.author,
      };

      // Fetch referenced original post for replies/quotes
      if (refTweet?.id) {
        try {
          const refData = await this.xFetch(
            `https://api.x.com/2/tweets/${refTweet.id}?tweet.fields=id,text,created_at,author_id`
          );
          if (refData.data) {
            post.referencedPost = {
              statusId: refData.data.id,
              sourceUri: `https://x.com/i/status/${refData.data.id}`,
              text: refData.data.text,
              header: "",
              date: refData.data.created_at,
              contentType: "post",
              interaction: { type: "original" },
              authorHandle: "",
              authorName: "",
            };
          }
        } catch {
          // Non-critical — continue without referenced post
        }
      }

      posts.push(post);
    }

    return posts;
  }
}

export function createXClient(): XClient {
  const token = process.env.X_BEARER_TOKEN;
  if (token) {
    logger.info("[X] Using real X API client");
    return new RealXClient(token);
  }
  logger.info("[X] Using mock X client (set X_BEARER_TOKEN for real API)");
  return new MockXClient();
}
