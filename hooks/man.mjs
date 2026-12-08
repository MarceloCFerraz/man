#!/usr/bin/env node
/**
 * SessionStart and UserPromptSubmit hook for the man plugin.
 *
 * Reads the hook event from stdin, applies a `/man <setting>...` switch when the prompt is one,
 * and keeps the detail level and tone per session. `--global` (or `-g`) also saves the settings
 * as the defaults new sessions start with. On session start (including after a resume
 * or a compaction) and on a `/man` command it prints the full voice rules for the active
 * settings; on every other prompt, a short reminder. It never blocks a session: any failure
 * ends in exit 0.
 *
 * Settings: detail `minimal | brief | normal | teach`, tone `formal | plain | casual`, plus `off`, `on`, `status`,
 * and `examples`, which shows the table in `examples.json` to the user straight from the hook, without calling the model.
 * Files: state in `<config>/man/state/<session_id>.json`, optional overlay in `<config>/man/personal.md`
 * (or the path in `MAN_PERSONAL`), defaults for new sessions in `<config>/man/defaults.json` (or the
 * path in `MAN_DEFAULTS`), where `<config>` is `CLAUDE_CONFIG_DIR` or `~/.claude`. Without saved
 * defaults, new sessions start at `normal` and `plain`.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync, existsSync, realpathSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { renderExamples } from "./examples.mjs";

export const DETAILS = ["minimal", "brief", "normal", "teach"];
export const TONES = ["formal", "plain", "casual"];
export const DEFAULT_STATE = Object.freeze({ detail: "normal", tone: "plain", enabled: true });
export const APPLIED_NOTE =
  "The user's prompt was a /man command and this hook has already applied it. Confirm the current settings in one short sentence and say nothing else.";
export const GLOBAL_NOTE =
  "The user's prompt was a /man command with --global and this hook has already applied it to this session and saved it as the default for new sessions. Confirm the current settings and that they are now the default, in one short sentence, and say nothing else.";
const GLOBAL_FLAGS = ["--global", "-g"];
const SETTINGS = [...DETAILS, ...TONES, "off", "on", "status", "examples"];

const VOICE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "voice");
const EXAMPLES_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "examples.json");
const STATE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The Claude config directory, honoring `CLAUDE_CONFIG_DIR`. */
function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

/** Directory holding one state file per session. */
export function stateDir() {
  return join(configDir(), "man", "state");
}

/** Path of the defaults new sessions start with, written by `/man <setting> --global`. */
export function defaultsPath() {
  return process.env.MAN_DEFAULTS || join(configDir(), "man", "defaults.json");
}

/** Path of the personal overlay appended after the shared rules. */
export function personalPath() {
  return process.env.MAN_PERSONAL || join(configDir(), "man", "personal.md");
}

/**
 * Parses a prompt that is a `/man` command. Accepts `/man` and the namespaced `/man:man`.
 * Returns the lower-cased words after it (an empty list for a bare `/man`), or null when the
 * prompt is not a `/man` command.
 */
export function parseCommand(prompt) {
  const match = /^\s*\/man(?::man)?(\s+[\s\S]*)?$/i.exec(prompt || "");
  if (!match) return null;
  return (match[1] || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Shows the examples table to the user by blocking the prompt with the table as the reason, so it
 * appears at once and the model is never called.
 */
function examplesOutput() {
  const reason = existsSync(EXAMPLES_PATH)
    ? renderExamples(JSON.parse(readFileSync(EXAMPLES_PATH, "utf8")))
    : "man: examples.json is missing from the plugin.";
  return JSON.stringify({ decision: "block", reason, hookSpecificOutput: { hookEventName: "UserPromptSubmit", suppressOriginalPrompt: true } }) + "\n";
}

/** Returns the state after one setting word. `status` and `examples` change nothing. */
function applySetting(state, setting) {
  if (DETAILS.includes(setting)) return { ...state, detail: setting, enabled: true };
  if (TONES.includes(setting)) return { ...state, tone: setting, enabled: true };
  if (setting === "off") return { ...state, enabled: false };
  if (setting === "on") return { ...state, enabled: true };
  return state;
}

/**
 * Applies the words of a `/man` command in order, so `/man brief casual` sets both. Returns the
 * new state, the settings to save as defaults when the words include `--global` or `-g`, and a
 * note for Claude when a word isn't a setting, in which case nothing is applied.
 */
export function applyCommand(state, words, defaults = DEFAULT_STATE) {
  const settings = words.filter((word) => !GLOBAL_FLAGS.includes(word));
  const unknown = settings.filter((word) => !SETTINGS.includes(word));
  if (unknown.length) {
    const valid = [...SETTINGS, "--global (or -g)"].join(", ");
    return { state, note: `The user's prompt "/man ${words.join(" ")}" has ${unknown.map((word) => `"${word}"`).join(", ")}, which is not a man setting. Nothing was changed. Say so in one sentence and list the valid ones: ${valid}.` };
  }
  const isGlobal = settings.length < words.length;
  return {
    state: settings.reduce(applySetting, state),
    defaults: isGlobal ? settings.reduce(applySetting, defaults) : undefined,
    note: isGlobal ? GLOBAL_NOTE : APPLIED_NOTE,
  };
}

/** Keeps the valid fields of saved settings and fills the rest from `fallback`. */
function validSettings(saved, fallback) {
  return {
    detail: DETAILS.includes(saved?.detail) ? saved.detail : fallback.detail,
    tone: TONES.includes(saved?.tone) ? saved.tone : fallback.tone,
    enabled: typeof saved?.enabled === "boolean" ? saved.enabled : fallback.enabled,
  };
}

/** Reads a JSON file, or returns null when it is missing or unreadable. */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** Writes a JSON file, creating its directory. A failed write is reported on stderr and the session goes on. */
function writeJson(path, value) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value) + "\n");
  } catch (error) {
    process.stderr.write(`man: could not save settings: ${error.message}\n`);
  }
}

/** Settings a new session starts with: the saved defaults, or the built-in ones. */
export function defaultState() {
  return validSettings(readJson(defaultsPath()), DEFAULT_STATE);
}

/** Saves the defaults new sessions start with. */
export function saveDefaults(defaults) {
  writeJson(defaultsPath(), defaults);
}

/** Session ids become file names, so only plain id characters are accepted. */
function isSafeSessionId(sessionId) {
  return typeof sessionId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(sessionId);
}

/** Loads a session's settings, falling back to the defaults for a new or unreadable session. */
export function loadState(sessionId) {
  const defaults = defaultState();
  if (!isSafeSessionId(sessionId)) return defaults;
  const saved = readJson(join(stateDir(), `${sessionId}.json`));
  return saved ? validSettings(saved, defaults) : defaults;
}

/** Saves a session's settings. A failed write is reported on stderr and the session goes on. */
export function saveState(sessionId, state) {
  if (!isSafeSessionId(sessionId)) return;
  writeJson(join(stateDir(), `${sessionId}.json`), state);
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
  return `man is on. Detail: ${state.detail}. Tone: ${state.tone}. Use /man ${DETAILS.join("|")}, /man ${TONES.join("|")}, /man examples, /man off.`;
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

  const words = hookEventName === "UserPromptSubmit" ? parseCommand(event.prompt) : null;
  if (words?.includes("examples")) return examplesOutput();
  let state = loadState(event.session_id);
  let note;
  if (words !== null) {
    let defaults;
    ({ state, defaults, note } = applyCommand(state, words, defaultState()));
    saveState(event.session_id, state);
    if (defaults) saveDefaults(defaults);
  }

  if (!state.enabled && words === null) return "";
  const needsFullRules = hookEventName === "SessionStart" || words !== null;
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
