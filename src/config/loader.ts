import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  SettingsSchema,
  WatchlistSchema,
  type Settings,
  type Watchlist,
  type PromptSlot,
} from "./schemas.js";

const PROJECT_ROOT = resolve(import.meta.dirname, "../..");

export function loadSettings(configDir?: string): Settings {
  const dir = configDir ?? join(PROJECT_ROOT, "config");
  const raw = readFileSync(join(dir, "settings.yaml"), "utf-8");
  const parsed = parseYaml(raw);
  return SettingsSchema.parse(parsed);
}

export function loadWatchlist(configDir?: string): Watchlist {
  const dir = configDir ?? join(PROJECT_ROOT, "config");
  const raw = readFileSync(join(dir, "watchlist.yaml"), "utf-8");
  const parsed = parseYaml(raw);
  return WatchlistSchema.parse(parsed);
}

export function loadPrompts(promptsDir?: string): {
  system: string;
  constraints: string;
  replySlots: PromptSlot[];
} {
  const dir = promptsDir ?? join(PROJECT_ROOT, "prompts");

  const system = readFileSync(join(dir, "system.md"), "utf-8").trim();
  const constraints = readFileSync(join(dir, "constraints.md"), "utf-8").trim();

  const repliesDir = join(dir, "replies");
  const files = readdirSync(repliesDir)
    .filter((f) => f.endsWith(".md"))
    .sort();

  const replySlots: PromptSlot[] = files.map((filename, i) => {
    const content = readFileSync(join(repliesDir, filename), "utf-8").trim();
    // Extract label from first heading or filename
    const headingMatch = content.match(/^#\s+(.+)/m);
    const label =
      headingMatch?.[1] ??
      filename.replace(/^\d+-/, "").replace(/\.md$/, "");
    return {
      index: i + 1,
      label,
      filename,
      content,
    };
  });

  return { system, constraints, replySlots };
}
