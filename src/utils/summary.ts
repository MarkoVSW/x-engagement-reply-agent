import { v4 as uuid } from "uuid";
import type { RunSummary } from "../config/schemas.js";

export class RunSummaryBuilder {
  private startedAt: Date;
  private dryRun: boolean;
  private errors: RunSummary["errors"] = [];
  private authorDetails: RunSummary["authorDetails"] = [];
  private counters = {
    postsFound: 0,
    postsProcessed: 0,
    postsSkipped: 0,
    mcpQueriesMade: 0,
    articlesMatched: 0,
    llmCallsMade: 0,
    asanaTasksCreated: 0,
    asanaSubtasksCreated: 0,
  };

  constructor(dryRun: boolean) {
    this.startedAt = new Date();
    this.dryRun = dryRun;
  }

  increment(key: keyof typeof this.counters, by = 1) {
    this.counters[key] += by;
  }

  addError(phase: string, message: string, author?: string) {
    this.errors.push({ phase, message, author });
  }

  addAuthorDetail(detail: RunSummary["authorDetails"][number]) {
    this.authorDetails.push(detail);
  }

  build(): RunSummary {
    const completedAt = new Date();
    return {
      runId: uuid(),
      startedAt: this.startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      dryRun: this.dryRun,
      durationMs: completedAt.getTime() - this.startedAt.getTime(),
      authorsProcessed: this.authorDetails.length,
      ...this.counters,
      errors: this.errors,
      authorDetails: this.authorDetails,
    };
  }
}
