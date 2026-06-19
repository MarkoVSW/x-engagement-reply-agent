import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { SoofiArticleMatch, McpQueryResult } from "./types.js";
import { logger } from "../utils/logger.js";

const MCP_ENDPOINT = "https://investors-mcp.vercel.app/mcp";

export class McpArticleClient {
  private client: Client;
  private transport: StreamableHTTPClientTransport;
  private connected = false;

  constructor() {
    this.transport = new StreamableHTTPClientTransport(
      new URL(MCP_ENDPOINT)
    );
    this.client = new Client({
      name: "x-engagement-agent",
      version: "1.0.0",
    });
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    logger.info({ endpoint: MCP_ENDPOINT }, "Connecting to MCP...");
    await this.client.connect(this.transport);
    this.connected = true;
    logger.info("MCP connected");
  }

  async queryArticles(
    postText: string,
    topK: number
  ): Promise<McpQueryResult> {
    if (!this.connected) await this.connect();

    logger.debug(
      { queryLength: postText.length, topK },
      "Querying MCP for article matches"
    );

    const result = await this.client.callTool({
      name: "queryInvestorContent",
      arguments: {
        query: postText,
        author: "Soofi Safavi",
        contentType: "article",
        segmentType: "article_full",
        topK,
      },
    });

    const articles = this.parseToolResult(result);

    logger.info(
      { matchCount: articles.length, topScore: articles[0]?.rawScore ?? 0 },
      `MCP returned ${articles.length} article matches`
    );

    return { articles, queryText: postText };
  }

  private parseToolResult(result: any): SoofiArticleMatch[] {
    // The MCP tool returns content as text blocks
    const content = result.content;
    if (!content || !Array.isArray(content)) {
      logger.debug({ resultKeys: Object.keys(result ?? {}) }, "No content array in MCP result");
      return [];
    }

    // Find the text content block
    const textBlock = content.find((c: any) => c.type === "text");
    if (!textBlock?.text) {
      logger.debug({ contentTypes: content.map((c: any) => c.type) }, "No text block in MCP content");
      return [];
    }

    // Check for MCP error response
    if (textBlock.text.startsWith("MCP error")) {
      logger.warn({ error: textBlock.text.substring(0, 200) }, "MCP returned error");
      return [];
    }

    try {
      const parsed = JSON.parse(textBlock.text);

      // Handle different response shapes
      const items = Array.isArray(parsed)
        ? parsed
        : parsed.results ?? parsed.matches ?? parsed.data ?? [];

      return items.map((item: any) => ({
        title: item.metadata?.title ?? item.title ?? "Untitled",
        sourceUri: item.metadata?.sourceUri ?? item.sourceUri ?? item.url ?? "",
        rawScore: item.score ?? item.similarity ?? item.rawScore ?? 0,
        score: Math.round((item.score ?? item.similarity ?? 0) * 100),
        excerpt:
          item.blob?.content?.substring(0, 500) ??
          item.excerpt ??
          item.content?.substring(0, 500) ??
          "",
        contentType: item.metadata?.contentType ?? item.contentType ?? "article",
        segmentType:
          item.metadata?.segmentType ?? item.segmentType ?? "article_full",
      }));
    } catch (err) {
      logger.warn(
        { error: (err as Error).message, textPreview: textBlock.text?.substring(0, 200) },
        "MCP response parse error"
      );
      return [];
    }
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;
    try {
      await this.client.close();
    } catch {
      // Ignore close errors
    }
    this.connected = false;
    logger.info("MCP disconnected");
  }
}
