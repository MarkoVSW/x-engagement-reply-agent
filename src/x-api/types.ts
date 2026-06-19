export interface PostInteraction {
  type: "original" | "reply" | "quote" | "repost" | "unknown";
  parentStatusId?: string;
  replyTargetHandle?: string;
}

export interface ParsedPost {
  statusId: string;
  sourceUri: string;
  text: string;
  header: string;
  date: string;
  contentType: "post" | "article" | "unknown";
  interaction: PostInteraction;
  authorHandle: string;
  authorName: string;
  referencedPost?: ParsedPost;
}
