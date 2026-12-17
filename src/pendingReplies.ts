/**
 * Plain-text replies to a question the agent asked (spec 2042 §5.14 channel
 * parity, criterion 30).
 *
 * Telegram declares no decoration for buttons (`decision_card` and
 * `follow_up_options` are not rendered here), so an agent's choice, slot or
 * topic question reaches the user as a numbered list. The user answers with
 * the number or the label, and the channel SDK's typed-reply helpers
 * (`rememberInteractive`, `resolveTypedInteractiveReply`) turn that reply back
 * into the text a button tap would have carried, for as long as the SDK keeps
 * a shown question answerable (`PENDING_INTERACTIVE_TTL_MS`), the same as in
 * the other text channels.
 *
 * One-shot per person and chat: the next message of that person resolves or
 * discards the pending question. Anything that is not a clear pick passes
 * through unchanged, so an ordinary answer in words still works.
 */

/** The key a shown question is kept under: one person in one chat. */
export function pendingReplyKey(chatId: number, userId: number | undefined): string {
  return `${String(chatId)}:${userId === undefined ? 'anon' : String(userId)}`;
}
