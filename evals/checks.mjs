/**
 * Mechanical checks for eval replies. They catch the obvious tells of generated text and
 * confirm the detail levels actually differ in length. They don't judge whether a reply
 * reads like a person; a human reading the report does that.
 */
import { DETAILS } from "../hooks/man.mjs";

const ANNOUNCING_OPENER = /^(short answer|short version|tl;?dr|great question|here'?s (the|a) (breakdown|summary))/i;
const SLOP_WORDS = /\b(delve|seamless(ly)?|leverage|robust)\b/i;
const MAX_PROSE_WORDS = { minimal: 15, brief: 40, normal: 220 };

/** Splits a reply into paragraphs, ignoring code blocks. */
function paragraphs(reply) {
  return reply.replace(/```[\s\S]*?```/g, "").split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
}

/** Counts words outside code blocks. */
export function proseWords(reply) {
  return reply.replace(/```[\s\S]*?```/g, "").split(/\s+/).filter(Boolean).length;
}

/** Returns the problems found in one reply, as short descriptions. */
export function checkReply(reply, { isDraft = false, setting = "" } = {}) {
  const problems = [];
  if (reply.includes("—")) problems.push("contains an em-dash");
  if (ANNOUNCING_OPENER.test(reply.trim())) problems.push("opens by announcing the answer");
  if (SLOP_WORDS.test(reply)) problems.push(`uses filler word "${reply.match(SLOP_WORDS)[0]}"`);
  const labelled = paragraphs(reply).flatMap((paragraph) => paragraph.split("\n")).filter((line) => /^(\d+\.\s+|[-*]\s+)?\*\*[^*]+\*\*/.test(line.trim())).length;
  if (labelled >= 2) problems.push(`${labelled} paragraphs or items open with a bold label`);
  if (setting !== "teach" && /^#{1,6} /m.test(reply.replace(/```[\s\S]*?```/g, ""))) problems.push("uses headers");
  const words = proseWords(reply);
  if (!isDraft && words > (MAX_PROSE_WORDS[setting] ?? Infinity)) problems.push(`${words} words of prose, over ${MAX_PROSE_WORDS[setting]} for ${setting}`);
  if ((setting === "minimal" || setting === "brief") && reply.includes("```")) problems.push(`uses a code block at ${setting}`);
  if (isDraft) problems.push(...checkDraft(reply));
  return problems;
}

/** Checks a draft message for lower-case sentence starts and a lower-case "i". */
export function checkDraft(reply) {
  const problems = [];
  const text = reply.replace(/https?:\/\/\S+/g, "URL");
  const lowerStart = /(?:^|[.!?]\s+|\n\s*)([a-z]\w*)/m.exec(text);
  if (lowerStart) problems.push(`sentence starts lower-case: "${lowerStart[1]}"`);
  if (/\bi\b/.test(text)) problems.push('lower-case "i"');
  return problems;
}

/** Confirms word count rises with each detail level, minimal to teach. Returns a problem description or null. */
export function checkLengthOrder(repliesBySetting) {
  const counts = DETAILS.map((setting) => repliesBySetting[setting].split(/\s+/).length);
  if (counts.every((count, index) => index === 0 || counts[index - 1] < count)) return null;
  return `length not rising with detail (${DETAILS.map((setting, index) => `${setting} ${counts[index]}`).join(", ")})`;
}
