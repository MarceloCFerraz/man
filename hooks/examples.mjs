/**
 * Renders `examples.json` as a plain-text table for `/man examples`. Claude Code shows a hook's
 * block message as raw text, so the table is drawn with box characters at a fixed width
 * instead of relying on markdown.
 */
export const TABLE_WIDTH = 98;
const LABEL_WIDTH = 7;
const CELL_WIDTH = 26;

/** Splits `text` into lines of at most `width` characters, breaking between words. */
export function wrapText(text, width) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** A horizontal border, using the given corner and junction characters. */
function border(left, junction, right) {
  return left + "─".repeat(LABEL_WIDTH + 2) + [0, 1, 2].map(() => junction + "─".repeat(CELL_WIDTH + 2)).join("") + right;
}

/** The text lines of one table row: a label and three wrapped cells, padded to the same height. */
function rowLines(label, cells) {
  const wrapped = cells.map((cell) => wrapText(cell, CELL_WIDTH));
  const height = Math.max(1, ...wrapped.map((lines) => lines.length));
  return Array.from({ length: height }, (_, index) => {
    const parts = [index === 0 ? label : "", ...wrapped.map((lines) => lines[index] || "")];
    return `│ ${parts[0].padEnd(LABEL_WIDTH)} │ ${parts.slice(1).map((part) => part.padEnd(CELL_WIDTH)).join(" │ ")} │`;
  });
}

/**
 * Renders the question and its answers as a box-drawn table, detail levels as rows and tones as
 * columns, in the order `answers` lists them.
 */
export function renderExamples({ question, answers }) {
  const details = Object.keys(answers);
  const tones = Object.keys(answers[details[0]]);
  const rows = details.map((detail) => rowLines(detail, tones.map((tone) => answers[detail][tone])));
  return [
    `man examples. "${question}" at each detail level and tone:`,
    "",
    border("┌", "┬", "┐"),
    ...rowLines("", tones),
    ...rows.flatMap((lines) => [border("├", "┼", "┤"), ...lines]),
    border("└", "┴", "┘"),
    "",
    `Pick a detail level with /man ${details.join("|")} and a tone with /man ${tones.join("|")}.`,
    `They combine: /man ${details[0]} ${tones.at(-1)} gets you the top-right answer.`,
  ].join("\n");
}
