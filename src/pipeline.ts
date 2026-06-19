import { loadSettings, loadWatchlist, loadPrompts } from "./config/loader.js";
import type { Settings, WatchAuthor } from "./config/schemas.js";
import { StateManager } from "./state/manager.js";
import { createXClient, type XClient } from "./x-api/client.js";
import { McpArticleClient } from "./mcp/client.js";
import { generateRepliesForArticle } from "./llm/drafts.js";
import { createAsanaClient, type AsanaClient } from "./asana/client.js";
import { createAsanaTasksForPost, shouldSkipAuthor } from "./asana/tasks.js";
import type { SoofiArticleMatch } from "./mcp/types.js";
import type { ParsedPost } from "./x-api/types.js";
import type { ReplyGenerationResult } from "./llm/types.js";
import { RunSummaryBuilder } from "./utils/summary.js";
import { logger } from "./utils/logger.js";

export interface PipelineOptions {
  dryRun: boolean;
  authorFilter?: string;
  batchSizeOverride?: number;
}

export async function runPipeline(options: PipelineOptions) {
  const summary = new RunSummaryBuilder(options.dryRun);

  logger.info(
    { dryRun: options.dryRun, authorFilter: options.authorFilter },
    "Starting pipeline run"
  );

  // 1. Load config
  const settings = loadSettings();
  const watchlist = loadWatchlist();
  const prompts = loadPrompts();
  const state = new StateManager();

  logger.info(
    {
      authors: watchlist.authors.filter((a) => a.active).length,
      promptSlots: prompts.replySlots.length,
      model: settings.modelId,
    },
    "Config loaded"
  );

  // 2. Initialize clients
  const xClient = createXClient();
  const mcpClient = new McpArticleClient();
  const asanaClient = createAsanaClient();

  try {
    // Connect MCP
    await mcpClient.connect();

    // 3. Select author batch
    const activeAuthors = watchlist.authors.filter((a) => a.active);
    let batch: WatchAuthor[];

    if (options.authorFilter) {
      const filtered = activeAuthors.filter(
        (a) => a.handle.toLowerCase() === options.authorFilter!.toLowerCase()
      );
      if (filtered.length === 0) {
        logger.error(
          { handle: options.authorFilter },
          "Author not found in watchlist"
        );
        return summary.build();
      }
      batch = filtered;
    } else {
      const batchSize =
        options.batchSizeOverride ?? settings.defaultBatchSize;
      const cursor = state.current.batchCursor;
      batch = activeAuthors.slice(cursor, cursor + batchSize);
      if (batch.length === 0) {
        // Wrap around
        batch = activeAuthors.slice(0, batchSize);
      }
    }

    logger.info(
      { batchSize: batch.length, handles: batch.map((a) => a.handle) },
      "Processing author batch"
    );

    // 4. Process each author
    for (const author of batch) {
      await processAuthor(
        author,
        settings,
        prompts,
        state,
        xClient,
        mcpClient,
        asanaClient,
        summary,
        options.dryRun
      );
    }

    // 5. Advance cursor and persist state
    if (!options.dryRun) {
      state.advanceBatchCursor(activeAuthors.length);
      state.save();
      logger.info("State persisted");
    } else {
      logger.info("[DryRun] State NOT persisted");
    }
  } finally {
    await mcpClient.disconnect();
  }

  const result = summary.build();
  logger.info(
    {
      runId: result.runId,
      durationMs: result.durationMs,
      dryRun: result.dryRun,
      authorsProcessed: result.authorsProcessed,
      postsFound: result.postsFound,
      postsProcessed: result.postsProcessed,
      articlesMatched: result.articlesMatched,
      llmCallsMade: result.llmCallsMade,
      asanaTasksCreated: result.asanaTasksCreated,
      asanaSubtasksCreated: result.asanaSubtasksCreated,
      errors: result.errors.length,
    },
    "Pipeline run complete"
  );

  return result;
}

async function processAuthor(
  author: WatchAuthor,
  settings: Settings,
  prompts: ReturnType<typeof loadPrompts>,
  state: StateManager,
  xClient: XClient,
  mcpClient: McpArticleClient,
  asanaClient: AsanaClient,
  summary: RunSummaryBuilder,
  dryRun: boolean
) {
  const authorDetail = {
    handle: author.handle,
    postsFound: 0,
    postsWithMatches: 0,
    tasksCreated: 0,
  };

  try {
    const authorState = state.getAuthorState(author.handle);

    // Fetch new posts
    const posts = await xClient.fetchNewPosts(
      author,
      authorState.lastSeenStatusId
    );

    authorDetail.postsFound = posts.length;
    summary.increment("postsFound", posts.length);

    if (posts.length === 0) {
      logger.info({ handle: author.handle }, "No new posts found");
      summary.addAuthorDetail(authorDetail);
      return;
    }

    // Update lastSeenStatusId to the most recent post
    const latestId = posts.reduce((max, p) =>
      BigInt(p.statusId) > BigInt(max) ? p.statusId : max,
      posts[0].statusId
    );

    // Process each post
    for (const post of posts) {
      if (state.isPostProcessed(author.handle, post.statusId)) {
        logger.debug(
          { statusId: post.statusId },
          "Post already processed, skipping"
        );
        summary.increment("postsSkipped");
        continue;
      }

      await processPost(
        post,
        settings,
        prompts,
        state,
        mcpClient,
        asanaClient,
        summary,
        authorDetail,
        dryRun
      );

      if (!dryRun) {
        state.updateAuthor(author.handle, {
          addProcessedId: post.statusId,
        });
      }

      summary.increment("postsProcessed");
    }

    if (!dryRun) {
      state.updateAuthor(author.handle, { lastSeenStatusId: latestId });
    }
  } catch (err) {
    const msg = (err as Error).message;
    logger.error({ handle: author.handle, error: msg }, "Error processing author");
    summary.addError("author-processing", msg, author.handle);
  }

  summary.addAuthorDetail(authorDetail);
}

async function processPost(
  post: ParsedPost,
  settings: Settings,
  prompts: ReturnType<typeof loadPrompts>,
  state: StateManager,
  mcpClient: McpArticleClient,
  asanaClient: AsanaClient,
  summary: RunSummaryBuilder,
  authorDetail: { postsWithMatches: number; tasksCreated: number },
  dryRun: boolean
) {
  logger.info(
    {
      statusId: post.statusId,
      author: post.authorHandle,
      interaction: post.interaction.type,
    },
    `Processing post from @${post.authorHandle}`
  );

  // Query MCP for article matches
  try {
    const mcpResult = await mcpClient.queryArticles(
      post.text,
      settings.defaultTopK
    );
    summary.increment("mcpQueriesMade");

    const articles = mcpResult.articles;

    if (articles.length === 0) {
      logger.info({ statusId: post.statusId }, "No article matches found");
      return;
    }

    const topScore = articles[0].rawScore;
    logger.info(
      {
        statusId: post.statusId,
        matchCount: articles.length,
        topScore: topScore.toFixed(3),
      },
      `Found ${articles.length} article matches (top: ${topScore.toFixed(3)})`
    );

    // Threshold gate for parent task
    if (topScore < settings.asanaTaskSimilarityThreshold) {
      logger.info(
        {
          topScore,
          threshold: settings.asanaTaskSimilarityThreshold,
        },
        "Top score below task threshold, skipping"
      );
      return;
    }

    // Filter articles above recommendation threshold, cap at top 3 for practical LLM usage
    const qualifiedArticles = articles
      .filter((a) => a.rawScore >= settings.articleSimilarityThreshold)
      .slice(0, 3);

    summary.increment("articlesMatched", qualifiedArticles.length);

    if (qualifiedArticles.length === 0) {
      logger.info(
        { threshold: settings.articleSimilarityThreshold },
        "No articles above recommendation threshold"
      );
      return;
    }

    authorDetail.postsWithMatches++;

    // Generate LLM reply drafts for each qualified article
    const replyResults: ReplyGenerationResult[] = [];

    for (const article of qualifiedArticles) {
      const result = await generateRepliesForArticle(
        post,
        article,
        articles,
        prompts.replySlots,
        prompts.system,
        prompts.constraints,
        settings
      );
      replyResults.push(result);
      summary.increment("llmCallsMade", prompts.replySlots.length);
    }

    // Create Asana tasks (skip if already tasked in a prior run)
    if (state.isUriTasked(post.authorHandle, post.sourceUri)) {
      logger.info({ sourceUri: post.sourceUri }, "Post already tasked, skipping Asana");
    } else if (!shouldSkipAuthor(post.authorHandle)) {
      const taskResult = await createAsanaTasksForPost(
        post,
        articles,
        replyResults,
        settings,
        asanaClient,
        dryRun
      );

      if (taskResult) {
        summary.increment("asanaTasksCreated");
        summary.increment("asanaSubtasksCreated", taskResult.subtaskCount);
        authorDetail.tasksCreated++;

        if (!dryRun) {
          state.updateAuthor(post.authorHandle, {
            addTaskedUri: post.sourceUri,
          });
        }
      }
    }
  } catch (err) {
    const msg = (err as Error).message;
    logger.error(
      { statusId: post.statusId, error: msg },
      "Error processing post"
    );
    summary.addError("post-processing", msg, post.authorHandle);
  }
}
