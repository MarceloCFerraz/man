/**
 * Tests for the man hook. Most run it the way Claude Code does: a subprocess with the event on
 * stdin and a throwaway CLAUDE_CONFIG_DIR, so state files and the overlay never touch the real one.
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, utimesSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCommand, applyCommand, DEFAULT_STATE } from "./man.mjs";
import { renderExamples } from "./examples.mjs";

const hookPath = join(dirname(fileURLToPath(import.meta.url)), "man.mjs");
let configDir;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), "man-test-"));
});

afterEach(() => {
  rmSync(configDir, { recursive: true, force: true });
});

function runHook(input, extraEnv = {}) {
  return execFileSync(process.execPath, [hookPath], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_CONFIG_DIR: configDir, MAN_PERSONAL: "", MAN_DEFAULTS: "", ...extraEnv },
  });
}

function prompt(text, sessionId = "session-a") {
  return runHook({ hook_event_name: "UserPromptSubmit", session_id: sessionId, prompt: text });
}

function sessionStart(source = "startup", sessionId = "session-a") {
  return runHook({ hook_event_name: "SessionStart", session_id: sessionId, source });
}

function contextOf(output) {
  return output ? JSON.parse(output).hookSpecificOutput.additionalContext : "";
}

function stateFile(sessionId) {
  return join(configDir, "man", "state", `${sessionId}.json`);
}

test("a new session gets the core rules at normal detail and plain tone", () => {
  const context = contextOf(runHook({ hook_event_name: "SessionStart", session_id: "session-a", source: "startup" }));
  assert.match(context, /Detail: normal\. Tone: plain\./);
  assert.match(context, /# How you write to the user/);
  assert.match(context, /# Detail level: normal/);
  assert.match(context, /# Tone: plain/);
  assert.match(context, /# Drafts the user will send to others/);
  assert.doesNotMatch(context, /# Detail level: brief|# Detail level: teach|# Tone: casual|# Tone: formal/);
});

test("the output names the event that fired", () => {
  const output = JSON.parse(runHook({ hook_event_name: "SessionStart", session_id: "session-a" }));
  assert.equal(output.hookSpecificOutput.hookEventName, "SessionStart");
});

test("/man minimal switches to the minimal level, shorter than brief", () => {
  assert.match(contextOf(prompt("/man minimal")), /# Detail level: minimal/);
  assert.equal(JSON.parse(readFileSync(stateFile("session-a"), "utf8")).detail, "minimal");
  assert.match(contextOf(prompt("hi")), /Detail: minimal\. Tone: plain\. Use \/man minimal\|brief\|normal\|teach,/);
});

test("/man brief switches the detail level and keeps it on later prompts", () => {
  assert.match(contextOf(prompt("/man brief")), /# Detail level: brief/);
  assert.deepEqual(JSON.parse(readFileSync(stateFile("session-a"), "utf8")), { detail: "brief", tone: "plain", enabled: true });
  assert.match(contextOf(prompt("why did the build fail?")), /Detail: brief\. Tone: plain\.[^\n]*\n\nWrite like a CEO answering from their phone between meetings\./);
});

test("/man teach switches to the teach level", () => {
  assert.match(contextOf(prompt("/man teach")), /# Detail level: teach/);
  assert.match(contextOf(prompt("what happened?")), /Write like a senior engineer walking a newer teammate through it\./);
});

test("a tone switch changes the tone and leaves the detail level alone", () => {
  prompt("/man teach");
  const context = contextOf(prompt("/man casual"));
  assert.match(context, /Detail: teach\. Tone: casual\./);
  assert.match(context, /# Tone: casual/);
  assert.match(contextOf(prompt("/man formal")), /Detail: teach\. Tone: formal\./);
});

test("/man status reports the settings without changing them", () => {
  prompt("/man brief");
  assert.match(contextOf(prompt("/man status")), /Detail: brief\. Tone: plain\./);
});

test("/man off stops the context on later prompts and /man on brings back the last settings", () => {
  prompt("/man casual");
  assert.match(contextOf(prompt("/man off")), /man is off for this session/);
  assert.equal(prompt("hello"), "");
  assert.match(contextOf(prompt("/man on")), /Detail: normal\. Tone: casual\./);
  assert.match(contextOf(prompt("hello")), /Sound like the same person chatting with a teammate/);
});

test("/man status while off says it is off", () => {
  prompt("/man off");
  assert.match(contextOf(prompt("/man status")), /man is off for this session/);
});

test("settings switched in one session don't leak into another", () => {
  prompt("/man brief", "session-a");
  assert.match(contextOf(prompt("hi", "session-b")), /Detail: normal\./);
});

test("an unknown setting is reported to Claude and nothing changes", () => {
  const context = contextOf(prompt("/man loud"));
  assert.match(context, /"\/man loud" has "loud", which is not a man setting/);
  assert.match(context, /Detail: normal\. Tone: plain\./);
});

test("the personal overlay is appended when it exists", () => {
  const overlay = join(configDir, "man", "personal.md");
  mkdirSync(dirname(overlay), { recursive: true });
  writeFileSync(overlay, "Sign off as the user.\n");
  assert.match(contextOf(sessionStart()), /Sign off as the user\.$/);
});

test("MAN_PERSONAL points at an overlay elsewhere", () => {
  const overlay = join(configDir, "elsewhere.md");
  writeFileSync(overlay, "Overlay from elsewhere.\n");
  assert.match(contextOf(runHook({ hook_event_name: "SessionStart", session_id: "s" }, { MAN_PERSONAL: overlay })), /Overlay from elsewhere\./);
});

test("a missing overlay is skipped without error", () => {
  assert.match(contextOf(sessionStart()), /# Drafts the user will send to others\n[\s\S]*correct either way/);
});

test("subagents get nothing", () => {
  assert.equal(runHook({ hook_event_name: "SessionStart", session_id: "s", agent_id: "sub-1" }), "");
});

test("empty or broken stdin exits cleanly with no output", () => {
  assert.equal(runHook(""), "");
  assert.equal(runHook("{not json"), "");
});

test("an unwritable state directory still injects the switched settings for that prompt", () => {
  mkdirSync(join(configDir, "man"), { recursive: true });
  writeFileSync(join(configDir, "man", "state"), "a file where the directory should be");
  assert.match(contextOf(prompt("/man brief")), /# Detail level: brief/);
});

test("a session id that isn't a plain id never becomes a file path", () => {
  prompt("/man brief", "../escape");
  assert.equal(existsSync(join(configDir, "man", "escape.json")), false);
  assert.equal(existsSync(join(configDir, "man", "state")), false);
});

test("session start removes state files older than a week and keeps recent ones", () => {
  prompt("/man brief", "old-session");
  prompt("/man brief", "recent-session");
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(stateFile("old-session"), eightDaysAgo, eightDaysAgo);
  runHook({ hook_event_name: "SessionStart", session_id: "new-session" });
  assert.equal(existsSync(stateFile("old-session")), false);
  assert.equal(existsSync(stateFile("recent-session")), true);
});

test("a corrupt state file falls back to the defaults", () => {
  mkdirSync(join(configDir, "man", "state"), { recursive: true });
  writeFileSync(stateFile("session-a"), "{oops");
  assert.match(contextOf(prompt("hi")), /Detail: normal\. Tone: plain\./);
});

test("parseCommand reads /man and /man:man with any number of words", () => {
  assert.deepEqual(parseCommand("/man brief"), ["brief"]);
  assert.deepEqual(parseCommand("  /man:man TEACH "), ["teach"]);
  assert.deepEqual(parseCommand("/man casual brief --global"), ["casual", "brief", "--global"]);
  assert.deepEqual(parseCommand("/man"), []);
});

test("parseCommand ignores prompts that aren't a /man command", () => {
  assert.equal(parseCommand("/manual brief"), null);
  assert.equal(parseCommand("please /man brief"), null);
  assert.equal(parseCommand(undefined), null);
});

test("applyCommand turning on a level also turns man back on", () => {
  const { state } = applyCommand({ ...DEFAULT_STATE, enabled: false }, ["brief"]);
  assert.deepEqual(state, { detail: "brief", tone: "plain", enabled: true });
});

test("applyCommand applies a level and a tone given together, in any order", () => {
  assert.deepEqual(applyCommand(DEFAULT_STATE, ["casual", "brief"]).state, { detail: "brief", tone: "casual", enabled: true });
});

test("applyCommand changes nothing when one word isn't a setting", () => {
  const { state, defaults, note } = applyCommand(DEFAULT_STATE, ["brief", "loud", "-g"]);
  assert.deepEqual(state, DEFAULT_STATE);
  assert.equal(defaults, undefined);
  assert.match(note, /"loud", which is not a man setting. Nothing was changed/);
});

test("applyCommand returns defaults only with --global or -g", () => {
  assert.equal(applyCommand(DEFAULT_STATE, ["brief"]).defaults, undefined);
  assert.equal(applyCommand(DEFAULT_STATE, ["brief", "--global"]).defaults.detail, "brief");
  assert.equal(applyCommand(DEFAULT_STATE, ["-g", "brief"]).defaults.detail, "brief");
});

test("applyCommand with --global changes only the named settings in the saved defaults", () => {
  const session = { detail: "teach", tone: "plain", enabled: true };
  const saved = { detail: "normal", tone: "formal", enabled: true };
  assert.deepEqual(applyCommand(session, ["casual", "-g"], saved).defaults, { detail: "normal", tone: "casual", enabled: true });
});

test("the hook runs through a symlinked path, as from a plugin cache", () => {
  const linkDir = mkdtempSync(join(tmpdir(), "man-link-"));
  const link = join(linkDir, "man.mjs");
  execFileSync("ln", ["-s", hookPath, link]);
  const output = execFileSync(process.execPath, [link], {
    input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "s", prompt: "hi" }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_CONFIG_DIR: configDir, MAN_PERSONAL: "", MAN_DEFAULTS: "" },
  });
  rmSync(linkDir, { recursive: true, force: true });
  assert.match(contextOf(output), /Detail: normal\./);
});

test("a /man prompt tells Claude it was already applied and to confirm in one sentence", () => {
  assert.match(contextOf(prompt("/man brief")), /already applied it\. Confirm the current settings in one short sentence/);
  assert.match(contextOf(prompt("/man off")), /already applied it/);
});

test("an ordinary prompt carries no confirmation note", () => {
  assert.doesNotMatch(contextOf(prompt("why is the build red?")), /already applied/);
});

test("an ordinary prompt gets the short reminder, not the full rules", () => {
  const context = contextOf(prompt("why is the build red?"));
  assert.match(context, /^man is on\. Detail: normal\. Tone: plain\./);
  assert.match(context, /Write enough to keep things moving/);
  assert.match(context, /Sound like a normal workday conversation/);
  assert.match(context, /For this reply: answer first/);
  assert.doesNotMatch(context, /# How you write to the user|Example\. The user asks/);
});

test("the reminder leaves the personal overlay out", () => {
  const overlay = join(configDir, "man", "personal.md");
  mkdirSync(dirname(overlay), { recursive: true });
  writeFileSync(overlay, "Sign off as the user.\n");
  assert.doesNotMatch(contextOf(prompt("hi")), /Sign off as the user/);
});

test("after a compaction the full rules come back with the session's own settings", () => {
  prompt("/man teach");
  const context = contextOf(sessionStart("compact"));
  assert.match(context, /Detail: teach\. Tone: plain\./);
  assert.match(context, /# How you write to the user/);
  assert.match(context, /# Detail level: teach/);
});

test("a /man switch sends the full rules for the new setting", () => {
  const context = contextOf(prompt("/man formal"));
  assert.match(context, /# How you write to the user/);
  assert.match(context, /# Tone: formal/);
});

test("the reminder is much shorter than the full rules", () => {
  const full = contextOf(sessionStart()).length;
  const reminder = contextOf(prompt("hi")).length;
  assert.ok(reminder * 4 < full, `reminder ${reminder} chars vs full ${full}`);
});

function defaultsFile() {
  return join(configDir, "man", "defaults.json");
}

test("/man brief casual --global applies both to this session and saves them for new sessions", () => {
  assert.match(contextOf(prompt("/man brief casual --global")), /saved it as the default for new sessions/);
  assert.deepEqual(JSON.parse(readFileSync(defaultsFile(), "utf8")), { detail: "brief", tone: "casual", enabled: true });
  assert.match(contextOf(sessionStart("startup", "session-b")), /Detail: brief. Tone: casual./);
  assert.match(contextOf(prompt("hi")), /Detail: brief. Tone: casual./);
});

test("/man brief without --global leaves new sessions on the defaults", () => {
  prompt("/man brief");
  assert.equal(existsSync(defaultsFile()), false);
  assert.match(contextOf(sessionStart("startup", "session-b")), /Detail: normal./);
});

test("a session switch still overrides the saved defaults for that session only", () => {
  prompt("/man teach -g", "session-a");
  prompt("/man brief", "session-b");
  assert.match(contextOf(sessionStart("compact", "session-b")), /Detail: brief./);
  assert.match(contextOf(sessionStart("startup", "session-c")), /Detail: teach./);
});

test("a corrupt defaults file falls back to the built-in defaults", () => {
  mkdirSync(join(configDir, "man"), { recursive: true });
  writeFileSync(defaultsFile(), "{oops");
  assert.match(contextOf(sessionStart()), /Detail: normal. Tone: plain./);
});

test("MAN_DEFAULTS points the hook at another defaults file", () => {
  const otherFile = join(configDir, "elsewhere.json");
  writeFileSync(otherFile, JSON.stringify({ detail: "teach", tone: "formal", enabled: true }));
  const context = contextOf(runHook({ hook_event_name: "SessionStart", session_id: "session-a" }, { MAN_DEFAULTS: otherFile }));
  assert.match(context, /Detail: teach. Tone: formal./);
});

test("an unknown word in a /man command changes nothing and asks Claude to list the settings", () => {
  prompt("/man brief");
  const context = contextOf(prompt("/man casual loud"));
  assert.match(context, /"loud", which is not a man setting/);
  assert.equal(JSON.parse(readFileSync(stateFile("session-a"), "utf8")).tone, "plain");
});

function blockOf(output) {
  return JSON.parse(output);
}

test("/man examples shows the examples table to the user without calling the model", () => {
  const output = blockOf(prompt("/man examples"));
  const examples = JSON.parse(readFileSync(join(dirname(hookPath), "..", "examples.json"), "utf8"));
  assert.equal(output.decision, "block");
  assert.equal(output.reason, renderExamples(examples));
  assert.equal(output.hookSpecificOutput.suppressOriginalPrompt, true);
});

test("/man examples leaves the session's settings alone", () => {
  prompt("/man brief");
  prompt("/man examples");
  assert.equal(JSON.parse(readFileSync(stateFile("session-a"), "utf8")).detail, "brief");
});

test("/man examples says so when examples.json is missing", () => {
  const pluginDir = mkdtempSync(join(tmpdir(), "man-plugin-"));
  mkdirSync(join(pluginDir, "hooks"));
  execFileSync("cp", [hookPath, join(dirname(hookPath), "examples.mjs"), join(pluginDir, "hooks")]);
  execFileSync("ln", ["-s", join(dirname(hookPath), "..", "voice"), join(pluginDir, "voice")]);
  const output = execFileSync(process.execPath, [join(pluginDir, "hooks", "man.mjs")], {
    input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "s", prompt: "/man examples" }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_CONFIG_DIR: configDir, MAN_PERSONAL: "", MAN_DEFAULTS: "" },
  });
  rmSync(pluginDir, { recursive: true, force: true });
  assert.match(blockOf(output).reason, /examples\.json is missing/);
});
