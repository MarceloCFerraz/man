/**
 * Runs headless Claude Code for the evals, with this checkout loaded as a plugin.
 * User settings, the user's CLAUDE.md and the personal overlay are left out, so replies show
 * the shipped voice only and never carry anything from the machine the eval ran on.
 */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const repoDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const workDir = mkdtempSync(join(tmpdir(), "man-eval-"));

/** Extra `claude` args given after `--` on the eval's command line. */
export function extraArgsFromCommandLine(argv = process.argv) {
  const separatorIndex = argv.indexOf("--");
  return separatorIndex === -1 ? [] : argv.slice(separatorIndex + 1);
}

/** Runs one `claude -p` call with the given args and resolves with its stdout. */
export function claude(args, extraArgs = extraArgsFromCommandLine()) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", ["-p", "--plugin-dir", repoDir, "--setting-sources", "project,local", "--tools", "", ...extraArgs, ...args], {
      cwd: workDir,
      env: { ...process.env, MAN_PERSONAL: join(workDir, "no-personal-overlay.md"), MAN_DEFAULT: "" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => (code === 0 ? resolve(stdout.trim()) : reject(new Error(`claude exited ${code}: ${stderr}`))));
  });
}

/** Starts a session switched to `setting` (no call needed for the defaults). `started` says whether the session exists yet. */
export async function startSession(sessionId, setting) {
  if (setting !== "normal" && setting !== "plain") await claude(["--session-id", sessionId, `/man ${setting}`]);
  return { sessionId, started: setting !== "normal" && setting !== "plain" };
}
