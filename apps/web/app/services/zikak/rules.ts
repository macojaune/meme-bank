// Only new entries use these amounts. MemeBank has no correction approval workflow yet.
export const rewards = {
  account_activated: 5,
  meme_published: 5,
  correction_accepted: 3,
  comment_text: 2,
  comment_emoji: 1,
} as const

// Keep the alternation in sync with ZIKAK internal/core/rules/comment.go.
// Remove an entire URL before inspecting mentions, digits, keycaps and the ℹ️ letter.
const nonText =
  /(?:https?:\/\/|www\.)[^\s\p{Z}<>]+|(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}(?:[/?#][^\s\p{Z}<>]*)?|@[\p{L}\p{M}\p{Nd}_]+(?:\.[\p{L}\p{M}\p{Nd}_]+)*|[0-9]\uFE0F?\u20E3|ℹ️/giu

export function commentReason(content: string) {
  return /[\p{L}\p{Nd}]/u.test(content.replace(nonText, ' ')) ? 'comment_text' : 'comment_emoji'
}
