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
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkReply, checkLengthOrder } from "./checks.mjs";

const repoDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const prompts = JSON.parse(readFileSync(join(repoDir, "evals", "prompts.json"), "utf8"));
const separatorIndex = process.argv.indexOf("--");
const extraArgs = separatorIndex === -1 ? [] : process.argv.slice(separatorIndex + 1);
const workDir = mkdtempSync(join(tmpdir(), "man-eval-"));
const CONCURRENCY = 4;

/** Runs one headless `claude -p` call and resolves with its stdout. */
function claude(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", ["-p", "--plugin-dir", repoDir, "--setting-sources", "project,local", "--tools", "", ...extraArgs, ...args], { cwd: workDir, env: { ...process.env, MAN_PERSONAL: join(workDir, "no-personal-overlay.md") } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => (code === 0 ? resolve(stdout.trim()) : reject(new Error(`claude exited ${code}: ${stderr}`))));
  });
}

/** Asks one prompt in a fresh session, after switching the session to `setting` unless it's a default. */
async function ask(prompt, setting) {
  const sessionId = randomUUID();
  if (setting === "normal" || setting === "plain") return claude(["--session-id", sessionId, prompt]);
  await claude(["--session-id", sessionId, `/man ${setting}`]);
  return claude(["--resume", sessionId, prompt]);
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
  const detailJobs = prompts.detail.flatMap((item) => ["brief", "normal", "teach"].map((setting) => ({ group: "detail", item, setting })));
  const toneJobs = prompts.tone.flatMap((item) => ["formal", "plain", "casual"].map((setting) => ({ group: "tone", item, setting })));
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
