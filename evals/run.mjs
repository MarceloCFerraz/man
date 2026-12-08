#!/usr/bin/env node
/**
 * Runs the eval prompts through headless Claude Code with this checkout loaded as a plugin,
 * once per detail level (tone plain) and once per tone (detail normal), and writes the replies
 * side by side to `evals/out/<date>.md` with the mechanical checks on top.
 *
 * Usage: `node evals/run.mjs [-- <extra claude args>]`. Extra args go to every `claude` call.
 * User settings, the user's CLAUDE.md and the personal overlay are left out, so the report shows
 * the shipped voice only and never carries anything from the machine it ran on.
 * Exits 1 when a check fails.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkReply, checkLengthOrder } from "./checks.mjs";
import { DETAILS, TONES } from "../hooks/man.mjs";
import { claude, startSession, repoDir } from "./claude.mjs";

const prompts = JSON.parse(readFileSync(join(repoDir, "evals", "prompts.json"), "utf8"));
const CONCURRENCY = 4;

/** Asks one prompt in a fresh session, after switching the session to `setting` unless it's a default. */
async function ask(prompt, setting) {
  const { sessionId, started } = await startSession(randomUUID(), setting);
  return claude([started ? "--resume" : "--session-id", sessionId, prompt]);
}

/** Runs the jobs with at most CONCURRENCY in flight, keeping results in job order. */
async function runAll(jobs) {
  const results = new Array(jobs.length);
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const index = next++;
      const { item, setting } = jobs[index];
      process.stderr.write(`${item.id} @ ${setting}\n`);
      results[index] = { ...jobs[index], reply: await ask(item.prompt, setting) };
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

/** Lists every (prompt, setting) pair the eval runs. */
function buildJobs() {
  const detailJobs = prompts.detail.flatMap((item) => DETAILS.map((setting) => ({ group: "detail", item, setting })));
  const toneJobs = prompts.tone.flatMap((item) => TONES.map((setting) => ({ group: "tone", item, setting })));
  return [...detailJobs, ...toneJobs];
}

/** Collects every failed check across the results. */
function collectFailures(results) {
  const failures = results.flatMap(({ item, setting, reply }) =>
    checkReply(reply, { isDraft: item.id.startsWith("draft-"), setting }).map((problem) => `${item.id} @ ${setting}: ${problem}`),
  );
  for (const item of prompts.detail) {
    const repliesBySetting = Object.fromEntries(results.filter((result) => result.item === item).map((result) => [result.setting, result.reply]));
    const problem = checkLengthOrder(repliesBySetting);
    if (problem) failures.push(`${item.id}: ${problem}`);
  }
  return failures;
}

/** Renders the report: checks first, then each prompt with its replies one after another. */
function renderReport(results, failures, date) {
  const lines = [`# man eval, ${date}`, "", `Runs: ${results.length}. Checks failed: ${failures.length}.`, ""];
  lines.push(...failures.map((failure) => `- ${failure}`), "");
  for (const item of [...prompts.detail, ...prompts.tone]) {
    lines.push(`## ${item.id}`, "", ...item.prompt.split("\n").map((line) => `> ${line}`), "");
    for (const { setting, reply } of results.filter((result) => result.item === item)) {
      lines.push(`### ${setting} (${reply.split(/\s+/).length} words)`, "", reply, "");
    }
  }
  return lines.join("\n");
}

const results = await runAll(buildJobs());
const failures = collectFailures(results);
const date = new Date().toISOString().slice(0, 10);
mkdirSync(join(repoDir, "evals", "out"), { recursive: true });
const reportPath = join(repoDir, "evals", "out", `${date}.md`);
writeFileSync(reportPath, renderReport(results, failures, date));
console.log(`${reportPath}\n${failures.length} check(s) failed`);
process.exit(failures.length ? 1 : 0);
