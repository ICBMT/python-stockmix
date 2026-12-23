/** Filler words ignored when deriving keywords from free-text briefs. */
export const STOP = new Set(
  "the and for with that this from your you our are who what how into over under more than have has any all can will not out about their them they where when which while his her its was were been being also such these those other only very just like get got use used using make makes made want wants need needs find finding look looking sell sells selling buy buys business businesses company companies small online store stores shop shops website sites independent based".split(" "),
);

export function keywordsFrom(text: string, max = 12): string[] {
  const words = (text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []).filter((w) => !STOP.has(w));
  return [...new Set(words)].slice(0, max);
}
