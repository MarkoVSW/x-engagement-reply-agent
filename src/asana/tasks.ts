import type { AsanaClient } from "./client.js";
import type { Settings } from "../config/schemas.js";
import type { ParsedPost } from "../x-api/types.js";
import type { SoofiArticleMatch } from "../mcp/types.js";
import type { ReplyGenerationResult } from "../llm/types.js";
import { logger } from "../utils/logger.js";

const SOOFI_HANDLE = "ssafavi";

function composeXReplyLink(statusId: string, replyText: string): string {
  return `https://x.com/intent/tweet?in_reply_to=${statusId}&text=${encodeURIComponent(replyText)}`;
}

function buildParentTaskNotes(
  post: ParsedPost,
  articles: SoofiArticleMatch[],
  settings: Settings
): string {
  const articleRows = articles
    .slice(0, 5)
    .map(
      (a) =>
        `<li><strong>${a.title}</strong> (score: ${a.rawScore.toFixed(3)})<br/><a href="${a.sourceUri}">${a.sourceUri}</a><br/>${a.excerpt.substring(0, 200)}...</li>`
    )
    .join("\n");

  return `<h3>Source Post</h3>
<p><strong>Author:</strong> @${post.authorHandle} (${post.authorName})<br/>
<strong>URL:</strong> <a href="${post.sourceUri}">${post.sourceUri}</a><br/>
<strong>Date:</strong> ${post.date}</p>
<blockquote>${post.text}</blockquote>

<h3>Thresholds Applied</h3>
<ul>
<li>Asana task threshold: ${settings.asanaTaskSimilarityThreshold}</li>
<li>Article recommendation threshold: ${settings.articleSimilarityThreshold}</li>
</ul>

<h3>Top Article Matches</h3>
<ol>
${articleRows}
</ol>`;
}

function buildSubtaskNotes(
  post: ParsedPost,
  article: SoofiArticleMatch,
  draft: { suggestedResponse: string; whyRecommended: string; promptLabel: string }
): string {
  const composeLink = composeXReplyLink(post.statusId, draft.suggestedResponse);

  return `<h3>Draft Reply</h3>
<blockquote>${draft.suggestedResponse}</blockquote>

<h3>Why Recommended</h3>
<p>${draft.whyRecommended}</p>

<h3>Matched Article</h3>
<p><strong>${article.title}</strong> (score: ${article.rawScore.toFixed(3)})<br/>
<a href="${article.sourceUri}">${article.sourceUri}</a></p>

<h3>Post Reply on X</h3>
<p><a href="${composeLink}">Open X Compose</a></p>

<p><em>Prompt: ${draft.promptLabel}</em></p>`;
}

export function shouldSkipAuthor(handle: string): boolean {
  return handle.toLowerCase() === SOOFI_HANDLE;
}

export async function createAsanaTasksForPost(
  post: ParsedPost,
  articles: SoofiArticleMatch[],
  replyResults: ReplyGenerationResult[],
  settings: Settings,
  asanaClient: AsanaClient,
  dryRun: boolean
): Promise<{ parentGid: string; subtaskCount: number } | null> {
  if (shouldSkipAuthor(post.authorHandle)) {
    logger.info(
      { handle: post.authorHandle },
      "Skipping Asana task for corpus author's own post"
    );
    return null;
  }

  const projectGid = settings.asana?.projectGid ?? process.env.ASANA_PROJECT_GID ?? "";
  const sectionGid = settings.asana?.sectionGid ?? process.env.ASANA_SECTION_GID;
  const assigneeGid = settings.asana?.assigneeGid ?? process.env.ASANA_ASSIGNEE_GID;
  const thresholdAssigneeGid = settings.asana?.thresholdAssigneeGid;

  // Determine assignee based on threshold
  const topScore = articles[0]?.rawScore ?? 0;
  const useThresholdAssignee =
    thresholdAssigneeGid && topScore >= settings.articleSimilarityThreshold;
  const finalAssignee = useThresholdAssignee
    ? thresholdAssigneeGid
    : assigneeGid;

  const truncatedText =
    post.text.length > 60 ? post.text.substring(0, 60) + "..." : post.text;
  const parentName = `[X Reply] @${post.authorHandle} — "${truncatedText}"`;
  const notes = buildParentTaskNotes(post, articles, settings);

  if (dryRun) {
    logger.info(
      { name: parentName, subtasks: replyResults.reduce((n, r) => n + r.drafts.length, 0) },
      "[DryRun] Would create Asana parent task + subtasks"
    );
    return { parentGid: "dry-run", subtaskCount: replyResults.reduce((n, r) => n + r.drafts.length, 0) };
  }

  // Create parent task
  const parent = await asanaClient.createTask({
    name: parentName,
    notes,
    projectGid,
    sectionGid,
    assigneeGid: finalAssignee,
    dueOn: useThresholdAssignee
      ? new Date().toISOString().split("T")[0]
      : undefined,
  });

  logger.info(
    { gid: parent.gid, url: parent.permalinkUrl },
    `Created Asana parent task`
  );

  // Create subtasks for each (article × prompt) combination
  let subtaskCount = 0;
  for (const result of replyResults) {
    const article = articles.find((a) => a.sourceUri === result.articleUri) ?? articles[0];

    for (const draft of result.drafts) {
      const subtaskName = `[Slot ${draft.promptIndex}] ${result.articleTitle} — ${draft.promptLabel}`;
      const subtaskNotes = buildSubtaskNotes(post, article, draft);

      await asanaClient.createSubtask(parent.gid, {
        name: subtaskName,
        notes: subtaskNotes,
        assigneeGid: finalAssignee,
      });
      subtaskCount++;
    }
  }

  logger.info(
    { parentGid: parent.gid, subtaskCount },
    `Created ${subtaskCount} Asana subtasks`
  );

  return { parentGid: parent.gid, subtaskCount };
}
