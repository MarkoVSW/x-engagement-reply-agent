import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { AgentStateSchema, type AgentState } from "../config/schemas.js";

const PROJECT_ROOT = resolve(import.meta.dirname, "../..");
const DEFAULT_STATE_DIR = join(PROJECT_ROOT, "state");
const STATE_FILE = "agent-state.json";

export class StateManager {
  private filePath: string;
  private state: AgentState;

  constructor(stateDir?: string) {
    const dir = stateDir ?? DEFAULT_STATE_DIR;
    this.filePath = join(dir, STATE_FILE);
    this.state = this.load();
  }

  private load(): AgentState {
    if (!existsSync(this.filePath)) {
      return AgentStateSchema.parse({});
    }
    const raw = readFileSync(this.filePath, "utf-8");
    return AgentStateSchema.parse(JSON.parse(raw));
  }

  get current(): AgentState {
    return this.state;
  }

  getAuthorState(handle: string) {
    if (!this.state.authors[handle]) {
      this.state.authors[handle] = {
        processedStatusIds: [],
        asanaTaskedUris: [],
      };
    }
    return this.state.authors[handle];
  }

  updateAuthor(
    handle: string,
    update: {
      userId?: string;
      lastSeenStatusId?: string;
      addProcessedId?: string;
      addTaskedUri?: string;
    }
  ) {
    const author = this.getAuthorState(handle);
    if (update.userId) author.userId = update.userId;
    if (update.lastSeenStatusId) author.lastSeenStatusId = update.lastSeenStatusId;
    if (update.addProcessedId) {
      author.processedStatusIds.push(update.addProcessedId);
    }
    if (update.addTaskedUri) {
      author.asanaTaskedUris.push(update.addTaskedUri);
    }
  }

  isPostProcessed(handle: string, statusId: string): boolean {
    return this.getAuthorState(handle).processedStatusIds.includes(statusId);
  }

  isUriTasked(handle: string, uri: string): boolean {
    return this.getAuthorState(handle).asanaTaskedUris.includes(uri);
  }

  advanceBatchCursor(totalAuthors: number) {
    this.state.batchCursor =
      (this.state.batchCursor + 1) % Math.max(totalAuthors, 1);
  }

  save() {
    this.state.lastRunAt = new Date().toISOString();
    const tmpPath = this.filePath + ".tmp";
    writeFileSync(tmpPath, JSON.stringify(this.state, null, 2));
    renameSync(tmpPath, this.filePath);
  }
}
