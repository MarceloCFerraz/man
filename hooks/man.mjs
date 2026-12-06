#!/usr/bin/env node
/**
 * SessionStart and UserPromptSubmit hook for the man plugin.
 *
 * Reads the hook event from stdin, applies a `/man <setting>` switch when the prompt is one,
 * and keeps the detail level and tone per session. On session start (including after a resume
 * or a compaction) and on a `/man` command it prints the full voice rules for the active
 * settings; on every other prompt, a short reminder. It never blocks a session: any failure
 * ends in exit 0.
 *
 * Settings: detail `brief | normal | teach`, tone `formal | plain | casual`, plus `off`, `on`, `status`,
 * and `examples`, which shows one question answered at every combination of detail and tone.
 * Files: state in `<config>/man/state/<session_id>.json`, optional overlay in `<config>/man/personal.md`
 * (or the path in `MAN_PERSONAL`), where `<config>` is `CLAUDE_CONFIG_DIR` or `~/.claude`.
 * New sessions start at `normal` and `plain`, or at the level and tone named in `MAN_DEFAULT`.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync, existsSync, realpathSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

export const DETAILS = ["brief", "normal", "teach"];
export const TONES = ["formal", "plain", "casual"];
export const DEFAULT_STATE = Object.freeze({ detail: "normal", tone: "plain", enabled: true });
export const APPLIED_NOTE =
  "The user's prompt was a /man command and this hook has already applied it. Confirm the current settings in one short sentence and say nothing else.";

const VOICE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "voice");
const EXAMPLES_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "examples.md");
const STATE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The Claude config directory, honoring `CLAUDE_CONFIG_DIR`. */
function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

/** Directory holding one state file per session. */
export function stateDir() {
  return join(configDir(), "man", "state");
}

/** Path of the personal overlay appended after the shared rules. */
export function personalPath() {
  return process.env.MAN_PERSONAL || join(configDir(), "man", "personal.md");
}

/**
 * Parses the `/man` command at the start of a prompt.
 * Accepts `/man` and the namespaced `/man:man`. Returns the lower-cased argument
 * (empty string for a bare `/man`), or null when the prompt is not a `/man` command.
 */
export function parseCommand(prompt) {
  const match = /^\s*\/man(?::man)?(?:\s+(\S+))?\s*$/i.exec(prompt || "");
  if (!match) return null;
  return (match[1] || "").toLowerCase();
}

/**
 * The note that has Claude read `examples.md` and show it as it is, or say it's missing. It names
 * the file instead of inlining it, because Claude Code moves hook context over about 10,000
 * characters to a file and shows Claude only a preview.
 */
function examplesNote() {
  if (!existsSync(EXAMPLES_PATH)) return "The user asked for /man examples, but examples.md is missing from the plugin. Say so in one sentence.";
  return `The user asked for /man examples. Read ${EXAMPLES_PATH} and reply with its contents exactly as written, adding nothing before or after them. This reply ignores the detail and tone settings above.`;
}

/**
 * Returns the state after a `/man` argument, plus a note for Claude when the argument
 * is unknown or asks for the examples. `status`, `examples` and a bare `/man` change nothing.
 */
export function applyCommand(state, argument) {
  if (DETAILS.includes(argument)) return { state: { ...state, detail: argument, enabled: true } };
  if (TONES.includes(argument)) return { state: { ...state, tone: argument, enabled: true } };
  if (argument === "off") return { state: { ...state, enabled: false } };
  if (argument === "on") return { state: { ...state, enabled: true } };
  if (argument === "" || argument === "status") return { state };
  if (argument === "examples") return { state, note: examplesNote() };
  const valid = [...DETAILS, ...TONES, "off", "on", "status", "examples"].join(", ");
  return { state, note: `The user's prompt "/man ${argument}" is not a man setting. Say so in one sentence and list the valid ones: ${valid}.` };
}

/**
 * Settings a new session starts with: the built-in defaults, overridden by any level or tone
 * named in `MAN_DEFAULT` (for example `"brief casual"`). Words that aren't a level or tone are ignored.
 */
export function defaultState() {
  const words = (process.env.MAN_DEFAULT || "").toLowerCase().split(/[\s,]+/);
  return {
    ...DEFAULT_STATE,
    detail: words.find((word) => DETAILS.includes(word)) || DEFAULT_STATE.detail,
    tone: words.find((word) => TONES.includes(word)) || DEFAULT_STATE.tone,
  };
}

/** Session ids become file names, so only plain id characters are accepted. */
function isSafeSessionId(sessionId) {
  return typeof sessionId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(sessionId);
}

/** Loads a session's settings, falling back to the defaults for a new or unreadable session. */
export function loadState(sessionId) {
  const defaults = defaultState();
  if (!isSafeSessionId(sessionId)) return defaults;
  try {
    const saved = JSON.parse(readFileSync(join(stateDir(), `${sessionId}.json`), "utf8"));
    return {
      detail: DETAILS.includes(saved.detail) ? saved.detail : defaults.detail,
      tone: TONES.includes(saved.tone) ? saved.tone : defaults.tone,
      enabled: saved.enabled !== false,
    };
  } catch {
    return defaults;
  }
}

/** Saves a session's settings. A failed write is reported on stderr and the session goes on. */
export function saveState(sessionId, state) {
  if (!isSafeSessionId(sessionId)) return;
  try {
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(join(stateDir(), `${sessionId}.json`), JSON.stringify(state) + "\n");
  } catch (error) {
    process.stderr.write(`man: could not save settings: ${error.message}\n`);
  }
}

/** Deletes state files untouched for a week, so finished sessions don't pile up. */
export function pruneOldState(now = Date.now()) {
  try {
    for (const name of readdirSync(stateDir())) {
      const file = join(stateDir(), name);
      if (now - statSync(file).mtimeMs > STATE_MAX_AGE_MS) rmSync(file, { force: true });
    }
  } catch (error) {
    if (error.code !== "ENOENT") process.stderr.write(`man: could not prune old settings: ${error.message}\n`);
  }
}

/** Reads a voice file shipped with the plugin. */
function voiceFile(name) {
  return readFileSync(join(VOICE_DIR, `${name}.md`), "utf8").trim();
}

/** The first line of every context: what's active and how to change it. */
function statusLine(state) {
  return `man is on. Detail: ${state.detail}. Tone: ${state.tone}. Use /man brief|normal|teach, /man formal|plain|casual, /man examples, /man off.`;
}

/** The first paragraph under a voice file's heading, used as that file's one-line summary. */
function leadParagraph(name) {
  return voiceFile(name).replace(/^#.*\n+/, "").split(/\n\s*\n/)[0].trim();
}

/** Builds the full context for the active settings: core rules, one detail level, one tone, drafts, overlay. */
export function composeContext(state, note) {
  const sections = [
    statusLine(state),
    voiceFile("core"),
    voiceFile(`detail-${state.detail}`),
    voiceFile(`tone-${state.tone}`),
    voiceFile("drafts"),
  ];
  if (existsSync(personalPath())) sections.push(readFileSync(personalPath(), "utf8").trim());
  if (note) sections.push(note);
  return sections.join("\n\n");
}

/**
 * Builds the short per-prompt reminder: the status line, the lead paragraph of the active
 * detail and tone files, and the tells that most often slip back in.
 */
export function composeReminder(state) {
  return [statusLine(state), leadParagraph(`detail-${state.detail}`), leadParagraph(`tone-${state.tone}`), voiceFile("reminder")].join("\n\n");
}

/** Context for a session where man is off: only answers the status question and how to turn it back on. */
function offContext(note) {
  return ["man is off for this session. /man on turns it back on.", note].filter(Boolean).join("\n\n");
}

/** Handles one hook event and returns the JSON line to print, or an empty string for nothing. */
export function handleEvent(event) {
  if (!event || event.agent_id) return "";
  const hookEventName = event.hook_event_name || "UserPromptSubmit";
  if (hookEventName === "SessionStart") pruneOldState();

  const argument = hookEventName === "UserPromptSubmit" ? parseCommand(event.prompt) : null;
  let state = loadState(event.session_id);
  let note;
  if (argument !== null) {
    ({ state, note } = applyCommand(state, argument));
    note = note || APPLIED_NOTE;
    saveState(event.session_id, state);
  }

  if (!state.enabled && argument === null) return "";
  const needsFullRules = hookEventName === "SessionStart" || argument !== null;
  let additionalContext = offContext(note);
  if (state.enabled) additionalContext = needsFullRules ? composeContext(state, note) : composeReminder(state);
  return JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext } }) + "\n";
}

/** Parses the event Claude Code writes to stdin, or null when it is missing or malformed. */
function readEvent() {
  try {
    return JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    process.stdout.write(handleEvent(readEvent()));
  } catch (error) {
    process.stderr.write(`man: ${error.message}\n`);
  }
  process.exit(0);
}
