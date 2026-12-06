#!/usr/bin/env node
/**
 * Long-session eval: plays the 20-turn conversation in `evals/long-prompts.json` in one session
 * per detail level (`brief` and `normal`, tone plain) and writes every reply to
 * `evals/out/<date>-long.md`, with the mechanical checks per turn and a comparison of the first
 * five turns against the last five. The question it answers is whether turn 20 still reads
 * like turn 2.
 *
 * Usage: `node evals/long.mjs [-- <extra claude args>]`. Exits 1 when a check fails.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkReply, proseWords } from "./checks.mjs";
import { claude, startSession, repoDir } from "./claude.mjs";

const turns = JSON.parse(readFileSync(join(repoDir, "evals", "long-prompts.json"), "utf8"));
const SETTINGS = ["brief", "normal"];
const DRAFT_TURN = turns.findIndex((turn) => turn.startsWith("Draft"));

/** Plays every turn in one session at `setting` and returns the replies in order. */
async function playConversation(setting) {
  let { sessionId, started } = await startSession(randomUUID(), setting);
  const replies = [];
  for (const [index, turn] of turns.entries()) {
    process.stderr.write(`${setting} turn ${index + 1}\n`);
    replies.push(await claude([started ? "--resume" : "--session-id", sessionId, turn]));
    started = true;
  }
  return replies;
}

/** Average prose words over a range of replies. */
function averageWords(replies) {
  return Math.round(replies.reduce((sum, reply) => sum + proseWords(reply), 0) / replies.length);
}

/** Lists the failed checks for one conversation, labelled by turn. */
function conversationFailures(setting, replies) {
  return replies.flatMap((reply, index) =>
    checkReply(reply, { setting, isDraft: index === DRAFT_TURN }).map((problem) => `${setting} turn ${index + 1}: ${problem}`),
  );
}

/** Counts one setting's failures on the turns `isInRange` accepts. */
function countFailures(failures, setting, isInRange) {
  return failures.filter((failure) => failure.startsWith(`${setting} `) && isInRange(Number(failure.match(/turn (\d+)/)[1]))).length;
}

/** Renders the report: summary per setting, failures, then every turn with its reply. */
function renderReport(conversations, failures, date) {
  const lines = [`# man long-session eval, ${date}`, "", `${turns.length} turns per session. Checks failed: ${failures.length}.`, ""];
  for (const { setting, replies } of conversations) {
    const early = averageWords(replies.slice(0, 5));
    const late = averageWords(replies.slice(-5));
    const earlyFailures = countFailures(failures, setting, (turn) => turn <= 5);
    const lateFailures = countFailures(failures, setting, (turn) => turn > turns.length - 5);
    lines.push(`- ${setting}: turns 1-5 average ${early} words with ${earlyFailures} failed checks, turns 16-20 average ${late} words with ${lateFailures}.`);
  }
  lines.push("", ...failures.map((failure) => `- ${failure}`), "");
  for (const { setting, replies } of conversations) {
    lines.push(`## ${setting}`, "");
    replies.forEach((reply, index) => {
      lines.push(`### Turn ${index + 1} (${proseWords(reply)} words)`, "", `> ${turns[index]}`, "", reply, "");
    });
  }
  return lines.join("\n");
}

const conversations = await Promise.all(SETTINGS.map(async (setting) => ({ setting, replies: await playConversation(setting) })));
const failures = conversations.flatMap(({ setting, replies }) => conversationFailures(setting, replies));
const date = new Date().toISOString().slice(0, 10);
mkdirSync(join(repoDir, "evals", "out"), { recursive: true });
const reportPath = join(repoDir, "evals", "out", `${date}-long.md`);
writeFileSync(reportPath, renderReport(conversations, failures, date));
console.log(`${reportPath}\n${failures.length} check(s) failed`);
process.exit(failures.length ? 1 : 0);
