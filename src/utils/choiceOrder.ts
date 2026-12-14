/**
 * Generate display positions once per attempt. The values returned are
 * authored indices, which remain stable for scoring and cross-device review.
 */
export function choiceOrder(
  choices: readonly string[],
  random = Math.random,
): number[] {
  const order = choices.map((_, index) => index);
  // Reordering would change the meaning of "both A and C" or "all of the above".
  if (
    choices.some((c) =>
      /\b(?:all|none) of (?:the )?above\b|\b(?:both|either) [a-d]\b|\b[a-d] (?:and|or) [a-d]\b/i.test(
        c,
      ),
    )
  )
    return order;
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
