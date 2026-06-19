import "dotenv/config";
import express from "express";
import { resolve } from "node:path";
import { loadSettings, loadWatchlist, loadPrompts } from "./config/loader.js";
import { StateManager } from "./state/manager.js";
import { runPipeline } from "./pipeline.js";
import { logger } from "./utils/logger.js";

const app = express();
const PORT = process.env.PORT ?? 3000;

app.use(express.json());
app.use(express.static(resolve(import.meta.dirname, "../public")));

// Store last run results in memory for the UI
let lastRunResult: any = null;
let lastRunDetails: any[] = [];
let isRunning = false;

// Patch the pipeline to capture detailed results
import { createXClient } from "./x-api/client.js";
import { McpArticleClient } from "./mcp/client.js";
import { createAsanaClient, MockAsanaClient } from "./asana/client.js";
import { createAsanaTasksForPost, shouldSkipAuthor } from "./asana/tasks.js";
import { generateRepliesForArticle } from "./llm/drafts.js";
import { RunSummaryBuilder } from "./utils/summary.js";
import type { ReplyGenerationResult } from "./llm/types.js";
import type { SoofiArticleMatch } from "./mcp/types.js";
import type { ParsedPost } from "./x-api/types.js";

// API: Get current config
app.get("/api/config", (_req, res) => {
  try {
    const settings = loadSettings();
    const watchlist = loadWatchlist();
    const prompts = loadPrompts();
    res.json({ settings, watchlist, prompts });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// API: Get current state
app.get("/api/state", (_req, res) => {
  try {
    const state = new StateManager();
    res.json(state.current);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// API: Get last run results
app.get("/api/results", (_req, res) => {
  res.json({
    isRunning,
    summary: lastRunResult,
    details: lastRunDetails,
  });
});

// API: Run pipeline (with detailed capture)
app.post("/api/run", async (req, res) => {
  if (isRunning) {
    res.status(409).json({ error: "Pipeline already running" });
    return;
  }

  const { dryRun = true, author } = req.body;
  isRunning = true;
  lastRunDetails = [];

  // Don't await — return immediately and stream progress via /api/results
  res.json({ status: "started", dryRun, author });

  try {
    const settings = loadSettings();
    const watchlist = loadWatchlist();
    const prompts = loadPrompts();
    const state = new StateManager();
    const summary = new RunSummaryBuilder(dryRun);

    const xClient = createXClient();
    const mcpClient = new McpArticleClient();
    const asanaClient = createAsanaClient();

    await mcpClient.connect();

    const activeAuthors = watchlist.authors.filter((a) => a.active);
    let batch = activeAuthors;
    if (author) {
      batch = activeAuthors.filter(
        (a) => a.handle.toLowerCase() === author.toLowerCase()
      );
    }

    for (const watchAuthor of batch) {
      const authorState = state.getAuthorState(watchAuthor.handle);
      const posts = await xClient.fetchNewPosts(
        watchAuthor,
        authorState.lastSeenStatusId
      );
      summary.increment("postsFound", posts.length);

      const authorDetail = {
        handle: watchAuthor.handle,
        postsFound: posts.length,
        postsWithMatches: 0,
        tasksCreated: 0,
      };

      for (const post of posts) {
        if (state.isPostProcessed(watchAuthor.handle, post.statusId)) {
          summary.increment("postsSkipped");
          continue;
        }

        const postDetail: any = {
          post,
          articles: [],
          replies: [],
          asanaTask: null,
          skipped: false,
          skipReason: null,
        };

        try {
          const mcpResult = await mcpClient.queryArticles(
            post.text,
            settings.defaultTopK
          );
          summary.increment("mcpQueriesMade");

          const articles = mcpResult.articles;
          postDetail.articles = articles;

          if (articles.length === 0) {
            postDetail.skipped = true;
            postDetail.skipReason = "No article matches";
            lastRunDetails.push(postDetail);
            summary.increment("postsProcessed");
            continue;
          }

          const topScore = articles[0].rawScore;

          if (topScore < settings.asanaTaskSimilarityThreshold) {
            postDetail.skipped = true;
            postDetail.skipReason = `Top score ${topScore.toFixed(3)} below task threshold ${settings.asanaTaskSimilarityThreshold}`;
            lastRunDetails.push(postDetail);
            summary.increment("postsProcessed");
            continue;
          }

          const qualifiedArticles = articles
            .filter((a) => a.rawScore >= settings.articleSimilarityThreshold)
            .slice(0, 3);

          summary.increment("articlesMatched", qualifiedArticles.length);

          if (qualifiedArticles.length === 0) {
            postDetail.skipped = true;
            postDetail.skipReason = `No articles above recommendation threshold ${settings.articleSimilarityThreshold}`;
            lastRunDetails.push(postDetail);
            summary.increment("postsProcessed");
            continue;
          }

          authorDetail.postsWithMatches++;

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

          postDetail.replies = replyResults;

          if (!shouldSkipAuthor(post.authorHandle)) {
            const taskResult = await createAsanaTasksForPost(
              post,
              articles,
              replyResults,
              settings,
              asanaClient,
              dryRun
            );
            if (taskResult) {
              postDetail.asanaTask = taskResult;
              summary.increment("asanaTasksCreated");
              summary.increment("asanaSubtasksCreated", taskResult.subtaskCount);
              authorDetail.tasksCreated++;
            }
          } else {
            postDetail.skipped = true;
            postDetail.skipReason = "Corpus author's own post";
          }

          if (!dryRun) {
            state.updateAuthor(watchAuthor.handle, {
              addProcessedId: post.statusId,
            });
          }
        } catch (err) {
          postDetail.error = (err as Error).message;
          summary.addError("post-processing", (err as Error).message, watchAuthor.handle);
        }

        lastRunDetails.push(postDetail);
        summary.increment("postsProcessed");
      }

      if (!dryRun && posts.length > 0) {
        const latestId = posts.reduce((max, p) =>
          BigInt(p.statusId) > BigInt(max) ? p.statusId : max,
          posts[0].statusId
        );
        state.updateAuthor(watchAuthor.handle, { lastSeenStatusId: latestId });
      }

      summary.addAuthorDetail(authorDetail);
    }

    if (!dryRun) {
      state.advanceBatchCursor(activeAuthors.length);
      state.save();
    }

    await mcpClient.disconnect();
    lastRunResult = summary.build();

    // Capture mock Asana tasks if using mock client
    if (asanaClient instanceof MockAsanaClient) {
      (lastRunResult as any).mockAsanaTasks = asanaClient.createdTasks;
    }
  } catch (err) {
    logger.error({ error: (err as Error).message }, "Pipeline run failed");
    lastRunResult = { error: (err as Error).message };
  } finally {
    isRunning = false;
  }
});

app.listen(PORT, () => {
  logger.info({ port: PORT }, `Dashboard running at http://localhost:${PORT}`);
});
