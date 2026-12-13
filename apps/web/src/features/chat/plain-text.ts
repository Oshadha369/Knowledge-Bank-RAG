// Code is copied exactly as written.
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/;
// A pair of bold marks around words. Not the "**" of a power or of a keyword argument.
const BOLD = /(?<![\w*])\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*(?![\w*])/g;

/** An answer as it should be pasted elsewhere: without bold marks. */
export function plainText(markdown: string): string {
  return markdown
    .split(CODE)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(BOLD, "$1")))
    .join("");
}
