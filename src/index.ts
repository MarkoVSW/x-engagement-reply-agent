import "dotenv/config";
import { Command } from "commander";
import { runPipeline } from "./pipeline.js";
import { StateManager } from "./state/manager.js";
import { loadSettings, loadWatchlist, loadPrompts } from "./config/loader.js";
import { logger } from "./utils/logger.js";

const program = new Command();

program
  .name("x-engagement-agent")
  .description(
    "X Engagement Reply Agent — polls targeted authors, matches against Soofi articles, generates reply drafts"
  )
  .version("1.0.0");

program
  .command("run")
  .description("Run the polling pipeline")
  .option("--dry-run", "Skip Asana writes and state persistence", false)
  .option("--author <handle>", "Process only this author")
  .option("--batch-size <n>", "Override batch size", parseInt)
  .action(async (opts) => {
    try {
      const result = await runPipeline({
        dryRun: opts.dryRun,
        authorFilter: opts.author,
        batchSizeOverride: opts.batchSize,
      });

      // Print summary table
      console.log("\n=== Run Summary ===");
      console.log(`Run ID:           ${result.runId}`);
      console.log(`Duration:         ${result.durationMs}ms`);
      console.log(`Dry Run:          ${result.dryRun}`);
      console.log(`Authors:          ${result.authorsProcessed}`);
      console.log(`Posts Found:      ${result.postsFound}`);
      console.log(`Posts Processed:  ${result.postsProcessed}`);
      console.log(`Posts Skipped:    ${result.postsSkipped}`);
      console.log(`MCP Queries:      ${result.mcpQueriesMade}`);
      console.log(`Articles Matched: ${result.articlesMatched}`);
      console.log(`LLM Calls:        ${result.llmCallsMade}`);
      console.log(`Asana Tasks:      ${result.asanaTasksCreated}`);
      console.log(`Asana Subtasks:   ${result.asanaSubtasksCreated}`);
      console.log(`Errors:           ${result.errors.length}`);

      if (result.authorDetails.length > 0) {
        console.log("\n--- Per-Author ---");
        for (const ad of result.authorDetails) {
          console.log(
            `  @${ad.handle}: ${ad.postsFound} found, ${ad.postsWithMatches} matched, ${ad.tasksCreated} tasks`
          );
        }
      }

      if (result.errors.length > 0) {
        console.log("\n--- Errors ---");
        for (const err of result.errors) {
          console.log(`  [${err.phase}] ${err.author ?? ""}: ${err.message}`);
        }
      }

      console.log("");
    } catch (err) {
      logger.fatal({ error: (err as Error).message }, "Pipeline failed");
      process.exit(1);
    }
  });

program
  .command("status")
  .description("Show current agent state")
  .action(() => {
    try {
      const settings = loadSettings();
      const watchlist = loadWatchlist();
      const prompts = loadPrompts();
      const state = new StateManager();

      console.log("\n=== Agent Status ===");
      console.log(`Last Run:         ${state.current.lastRunAt ?? "never"}`);
      console.log(`Batch Cursor:     ${state.current.batchCursor}`);
      console.log(`Model:            ${settings.modelId}`);
      console.log(`Poll Interval:    ${settings.pollIntervalMinutes}m`);
      console.log(`Batch Size:       ${settings.defaultBatchSize}`);
      console.log(
        `Task Threshold:   ${settings.asanaTaskSimilarityThreshold}`
      );
      console.log(
        `Article Threshold: ${settings.articleSimilarityThreshold}`
      );

      const activeAuthors = watchlist.authors.filter((a) => a.active);
      console.log(`\nWatched Authors:  ${activeAuthors.length}`);
      for (const author of activeAuthors) {
        const as = state.current.authors[author.handle];
        console.log(
          `  @${author.handle} (${author.author}) — last seen: ${as?.lastSeenStatusId ?? "none"}, processed: ${as?.processedStatusIds.length ?? 0}, tasked: ${as?.asanaTaskedUris.length ?? 0}`
        );
      }

      console.log(`\nPrompt Slots:     ${prompts.replySlots.length}`);
      for (const slot of prompts.replySlots) {
        console.log(`  ${slot.index}. ${slot.label} (${slot.filename})`);
      }

      console.log("");
    } catch (err) {
      logger.error(
        { error: (err as Error).message },
        "Failed to load status"
      );
      process.exit(1);
    }
  });

program.parse();
