# How man works

man is one hook script and a folder of Markdown. The hook decides which voice files go into Claude's context; the voice files do the actual work.

```
event ──> hooks/man.mjs ──> state file for this session (detail, tone, on/off)
                 │
                 ├── session start, compaction, /man switch ──> full rules
                 │       status line + core.md + detail-<level>.md + tone-<tone>.md
                 │       + drafts.md + personal overlay, if present
                 │
                 └── any other prompt ──> short reminder
                         status line + lead paragraph of the level and tone files
                         + reminder.md
```

## When the hook runs

On `SessionStart` and every `UserPromptSubmit`, the same way caveman does it.

The full rules (about 1,100 words at `normal`) go in at session start and whenever the user switches with `/man`. `SessionStart` also fires after a resume and after a compaction, with the session's own id, so the full rules come back with the user's current settings when the early conversation gets summarized away.

Every other prompt gets a short reminder of about 150 words: the status line, the opening paragraph of the active detail and tone files, and `reminder.md`, which names the tells that most often creep back. It lands next to the user's message, which is the part of the context the model weighs most when writing the next reply. Sending the full rules on every turn would cost about seven times as much for little gain.

Subagents get nothing, because their output goes to the main agent and not to the user.

The hook never blocks a session. Broken stdin, an unreadable state file or an unwritable state directory all fall back to the defaults and exit 0.

## Switching

A prompt that is exactly `/man <setting>` (or `/man:man <setting>`) changes the session's state before the context is built, so the reply to the command is already written in the new setting. `commands/man.md` exists so Claude Code knows the command and tells Claude to acknowledge it in one sentence. An unknown setting adds a note asking Claude to list the valid ones. `/man examples` changes nothing. The hook blocks that prompt with a table as the block reason and the original prompt suppressed, so Claude Code shows it at once and the model is never called. Claude Code prints a block reason as raw text, not markdown, so `hooks/examples.mjs` draws the table with box characters at 98 columns. The answers in `examples.json` are written by hand: one short question at each of the twelve combinations, short enough to fit table cells.

A command can hold several words, applied in order, so `/man casual brief` sets both. If any word isn't a setting, nothing is applied and Claude lists the valid ones. With `--global` or `-g`, the same words are also applied to the saved defaults in `<config>/man/defaults.json` (or `MAN_DEFAULTS`), which new sessions start from. Only the named settings change there: `/man casual -g` keeps the saved detail level. A session's own state still wins over the defaults, and a missing or corrupt defaults file means `normal` and `plain`.

State is one JSON file per session id in `<config>/man/state/`. Session ids are checked to be plain id characters before they become file names. Files untouched for seven days are removed at session start.

## Why the voice files look the way they do

The first version of this idea was a single block of rules injected on every prompt. It helped, but replies still felt generated from the first turn on, so the problem was the rules, not how often they were sent. Three reasons stood out:

- It had one level, tuned to short, so there was no way to ask for depth.
- It was mostly a list of things not to do. A model told not to use bold labels and em-dashes stops using them and keeps the same report shape underneath.
- Its only example was a team message, so there was no picture of what a chat reply should look like.

So each detail file now answers the same question (a failed nightly sync) at its own depth, and each tone file answers another shared question in its tone. The model sees the same person several ways. The list of tells to avoid is kept short, in `core.md`.

Only the active level and tone are injected, which keeps the full rules around the size of the original block.

Why caveman's voice holds over long sessions and a plain human voice is harder: caveman is far from the model's default style, so a few caveman replies in the history keep pulling the next one the same way. A careful human voice is close to what the model already thinks it writes, so it slides back to headers, bullets and recaps easily. The per-prompt reminder exists for that.

## Drafts and the personal overlay

`drafts.md` covers text the user sends as themselves. It asks for capitals, correct punctuation and varied wording at any tone. Casual can loosen the wording for a casual audience, never the writing.

Anything specific to one person (their name, colleagues, products, a real message as an example) goes in their own `personal.md`, outside this repo. The eval runner leaves it out so reports show the shipped voice.

## Evals

`evals/run.mjs` runs each prompt in `evals/prompts.json` in a fresh headless session per setting, with user settings, the user's CLAUDE.md and the personal overlay left out, switching with a real `/man <setting>` first, so the command path is exercised too. `evals/checks.mjs` holds the mechanical checks. They catch tells and confirm length rises with detail; they can't say whether a reply sounds human, which is why the report puts the replies side by side for a person to read.
