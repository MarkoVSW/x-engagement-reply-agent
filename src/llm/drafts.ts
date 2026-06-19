import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import type { PromptSlot, Settings } from "../config/schemas.js";
import type { ParsedPost } from "../x-api/types.js";
import type { SoofiArticleMatch } from "../mcp/types.js";
import type { ReplyDraft, ReplyGenerationResult } from "./types.js";
import { logger } from "../utils/logger.js";

function buildArticleContext(articles: SoofiArticleMatch[]): string {
  return articles
    .map(
      (a, i) =>
        `Match ${i + 1} (score: ${a.rawScore.toFixed(3)}) | ${a.title}\nSource: ${a.sourceUri}\n${a.excerpt}`
    )
    .join("\n\n");
}

function buildUserPrompt(
  post: ParsedPost,
  article: SoofiArticleMatch,
  slotInstructions: string,
  allArticles: SoofiArticleMatch[]
): string {
  const referencedContext = post.referencedPost
    ? `\n\nReferenced post by @${post.referencedPost.authorHandle}:\n"${post.referencedPost.text}"`
    : "";

  return `## Target Post

Author: @${post.authorHandle} (${post.authorName})
URL: ${post.sourceUri}
Date: ${post.date}

"${post.text}"${referencedContext}

## Matched Soofi Article (score: ${article.rawScore.toFixed(3)})

Title: ${article.title}
Source: ${article.sourceUri}

${article.excerpt}

## All Soofi Article Context

${buildArticleContext(allArticles)}

## Reply Instructions

${slotInstructions}`;
}

export async function generateRepliesForArticle(
  post: ParsedPost,
  article: SoofiArticleMatch,
  allArticles: SoofiArticleMatch[],
  promptSlots: PromptSlot[],
  systemPrompt: string,
  constraintsPrompt: string,
  settings: Settings
): Promise<ReplyGenerationResult> {
  const model = openai(settings.modelId);
  const system = `${systemPrompt}\n\n## Response Constraints\n\n${constraintsPrompt}`;

  const drafts: ReplyDraft[] = [];

  for (const slot of promptSlots) {
    const userPrompt = buildUserPrompt(post, article, slot.content, allArticles);

    logger.debug(
      { slot: slot.index, label: slot.label, model: settings.modelId },
      `Generating reply draft for slot ${slot.index}`
    );

    try {
      const result = await generateText({
        model,
        system,
        prompt: userPrompt,
      });

      const response = result.text.trim();

      drafts.push({
        promptIndex: slot.index,
        promptLabel: slot.label,
        promptText: slot.content,
        suggestedResponse: response,
        whyRecommended: `Article "${article.title}" (similarity: ${article.rawScore.toFixed(3)}) is relevant to the target post by @${post.authorHandle}. This reply uses the ${slot.label} approach.`,
      });

      logger.info(
        {
          slot: slot.index,
          responseLength: response.length,
          tokens: result.usage?.totalTokens,
        },
        `Draft generated for slot ${slot.index}: ${response.substring(0, 80)}...`
      );
    } catch (err) {
      logger.error(
        { slot: slot.index, error: (err as Error).message },
        `Failed to generate draft for slot ${slot.index}`
      );
      drafts.push({
        promptIndex: slot.index,
        promptLabel: slot.label,
        promptText: slot.content,
        suggestedResponse: `[ERROR: ${(err as Error).message}]`,
        whyRecommended: "Generation failed",
      });
    }
  }

  return {
    postStatusId: post.statusId,
    articleTitle: article.title,
    articleUri: article.sourceUri,
    articleScore: article.rawScore,
    drafts,
  };
}
