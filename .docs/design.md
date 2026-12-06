# How man works

man is one hook script and a folder of Markdown. The hook decides which voice files go into Claude's context; the voice files do the actual work.

```
prompt ──> hooks/man.mjs ──> state file for this session (detail, tone, on/off)
                 │
                 └──> additionalContext = status line
                                         + voice/core.md
                                         + voice/detail-<level>.md
                                         + voice/tone-<tone>.md
                                         + voice/drafts.md
                                         + personal overlay, if present
```

## When the hook runs

On `SessionStart` and every `UserPromptSubmit`. Re-injecting on each prompt keeps the rules fresh in long sessions, where instructions from the start of the conversation lose their pull. Subagents get nothing, because their output goes to the main agent and not to the user.

The hook never blocks a session. Broken stdin, an unreadable state file or an unwritable state directory all fall back to the defaults and exit 0.

## Switching

A prompt that is exactly `/man <setting>` (or `/man:man <setting>`) changes the session's state before the context is built, so the reply to the command is already written in the new setting. `commands/man.md` exists so Claude Code knows the command and tells Claude to acknowledge it in one sentence. An unknown setting adds a note asking Claude to list the valid ones.

State is one JSON file per session id in `<config>/man/state/`. Session ids are checked to be plain id characters before they become file names. Files untouched for seven days are removed at session start.

## Why the voice files look the way they do

The first version of this idea was a single block of rules injected on every prompt. It helped, but replies still felt generated. Three reasons stood out:

- It had one level, tuned to short, so there was no way to ask for depth.
- It was mostly a list of things not to do. A model told not to use bold labels and em-dashes stops using them and keeps the same report shape underneath.
- Its only example was a team message, so there was no picture of what a chat reply should look like.

So each detail file now answers the same question (a failed nightly sync) at its own depth, and each tone file answers another shared question in its tone. The model sees the same person several ways. The list of tells to avoid is kept short, in `core.md`.

Only the active level and tone are injected, which keeps the context around the size of the original block.

## Drafts and the personal overlay

`drafts.md` covers text the user sends as themselves. It asks for capitals, correct punctuation and varied wording at any tone. Casual can loosen the wording for a casual audience, never the writing.

Anything specific to one person (their name, colleagues, products, a real message as an example) goes in their own `personal.md`, outside this repo. The eval runner leaves it out so reports show the shipped voice.

## Evals

`evals/run.mjs` runs each prompt in `evals/prompts.json` in a fresh headless session per setting, with user settings, the user's CLAUDE.md and the personal overlay left out, switching with a real `/man <setting>` first, so the command path is exercised too. `evals/checks.mjs` holds the mechanical checks. They catch tells and confirm length rises with detail; they can't say whether a reply sounds human, which is why the report puts the replies side by side for a person to read.
