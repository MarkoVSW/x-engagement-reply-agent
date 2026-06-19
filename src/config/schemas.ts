import { z } from "zod";

// --- Settings schema (config/settings.yaml) ---

export const AsanaConfigSchema = z.object({
  workspaceGid: z.string().default(""),
  projectGid: z.string().default(""),
  sectionGid: z.string().optional(),
  assigneeGid: z.string().optional(),
  thresholdAssigneeGid: z.string().optional(),
});

export const SettingsSchema = z.object({
  pollIntervalMinutes: z.number().min(1).max(1440).default(2),
  defaultBatchSize: z.number().min(1).max(20).default(5),
  defaultMaxPostsPerAuthor: z.number().min(1).max(100).default(20),
  defaultTopK: z.number().min(1).max(20).default(6),
  asanaTaskSimilarityThreshold: z.number().min(0).max(1).default(0),
  articleSimilarityThreshold: z.number().min(0).max(1).default(0.7),
  modelId: z.string().default("gpt-4.1-mini"),
  asana: AsanaConfigSchema.optional(),
});

export type Settings = z.infer<typeof SettingsSchema>;

// --- Watchlist schema (config/watchlist.yaml) ---

export const WatchAuthorSchema = z.object({
  author: z.string(),
  handle: z.string(),
  company: z.string().default(""),
  aliases: z
    .object({
      handles: z.array(z.string()).default([]),
      authors: z.array(z.string()).default([]),
    })
    .default({}),
  active: z.boolean().default(true),
});

export const WatchlistSchema = z.object({
  authors: z.array(WatchAuthorSchema),
});

export type WatchAuthor = z.infer<typeof WatchAuthorSchema>;
export type Watchlist = z.infer<typeof WatchlistSchema>;

// --- Agent state schema (state/agent-state.json) ---

export const AuthorStateSchema = z.object({
  userId: z.string().optional(),
  lastSeenStatusId: z.string().optional(),
  processedStatusIds: z.array(z.string()).default([]),
  asanaTaskedUris: z.array(z.string()).default([]),
});

export const AgentStateSchema = z.object({
  version: z.literal(1).default(1),
  lastRunAt: z.string().optional(),
  batchCursor: z.number().default(0),
  authors: z.record(z.string(), AuthorStateSchema).default({}),
});

export type AuthorState = z.infer<typeof AuthorStateSchema>;
export type AgentState = z.infer<typeof AgentStateSchema>;

// --- Prompt slot ---

export const PromptSlotSchema = z.object({
  index: z.number(),
  label: z.string(),
  filename: z.string(),
  content: z.string(),
});

export type PromptSlot = z.infer<typeof PromptSlotSchema>;

// --- Run summary ---

export const RunSummarySchema = z.object({
  runId: z.string(),
  startedAt: z.string(),
  completedAt: z.string(),
  dryRun: z.boolean(),
  durationMs: z.number(),
  authorsProcessed: z.number(),
  postsFound: z.number(),
  postsProcessed: z.number(),
  postsSkipped: z.number(),
  mcpQueriesMade: z.number(),
  articlesMatched: z.number(),
  llmCallsMade: z.number(),
  asanaTasksCreated: z.number(),
  asanaSubtasksCreated: z.number(),
  errors: z.array(
    z.object({
      phase: z.string(),
      author: z.string().optional(),
      message: z.string(),
    })
  ),
  authorDetails: z.array(
    z.object({
      handle: z.string(),
      postsFound: z.number(),
      postsWithMatches: z.number(),
      tasksCreated: z.number(),
    })
  ),
});

export type RunSummary = z.infer<typeof RunSummarySchema>;
