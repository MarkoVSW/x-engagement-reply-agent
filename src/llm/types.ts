export interface ReplyDraft {
  promptIndex: number;
  promptLabel: string;
  promptText: string;
  suggestedResponse: string;
  whyRecommended: string;
}

export interface ReplyGenerationResult {
  postStatusId: string;
  articleTitle: string;
  articleUri: string;
  articleScore: number;
  drafts: ReplyDraft[];
}
