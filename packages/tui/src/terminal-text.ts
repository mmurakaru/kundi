export function escapeTerminalControls(text: string): string {
  return text.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, (character) =>
    character === "\n" || character === "\t"
      ? character
      : `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

let segmenter: Intl.Segmenter | undefined;

export function graphemes(text: string) {
  segmenter ??= new Intl.Segmenter();

  return segmenter.segment(text);
}
