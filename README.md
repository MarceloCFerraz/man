# man

A Claude Code plugin that makes Claude write like a person.

AI replies tend to read like generated reports: a bold label on every paragraph, a recap at the end, three bullet points where one sentence would do, and words nobody uses out loud. man replaces that with one consistent voice, a plain-spoken colleague, and gives you two knobs for how that person talks to you.

**Detail** sets how much they say:

- `brief` is the busy lead between meetings. The answer and what happens next, in a couple of sentences.
- `normal` (the default) gives enough context to keep things moving without a round of follow-up questions.
- `teach` is a senior engineer walking a newer teammate through it: why things are the way they are, what follows from that, and what to do about it and when.

**Tone** sets how relaxed they sound: `formal`, `plain` (the default) or `casual`.

It's the same person at every setting. A brief reply on a busy day and a long one when you need the background should read like they came from the same colleague.

## Install

In Claude Code:

```
/plugin marketplace add MarceloCFerraz/man
/plugin install man@man
```

Needs Node.js on your PATH.

## Use

```
/man brief      /man normal     /man teach
/man formal     /man plain      /man casual
/man status     /man off        /man on
```

A setting sticks for the rest of the session and doesn't touch your other sessions. New sessions start at `normal` and `plain`.

For a one-off, just ask in your message ("explain this one properly", "just the answer"). Claude does that for one reply and goes back to your setting.

When Claude drafts something you'll send yourself, like a team message or a PR description, it writes as a careful writer: capitals, correct punctuation and varied wording, at any tone.

## Your own rules

Put anything personal in `~/.claude/man/personal.md` (or point `MAN_PERSONAL` at a file). It's added after the shared rules on every prompt. It's the place for your name, how you sign off, the people and products you mention, or an example of a message you actually sent.

## How it works

A hook adds the voice rules to Claude's context at session start and on every prompt, so they don't fade in long sessions. Only the active level and tone go in. The rules live in [`voice/`](voice/) as plain Markdown, and each level shows the same example question answered at its depth, so Claude sees one person three ways rather than a list of bans. More in [`.docs/design.md`](.docs/design.md).

Settings are kept per session in `~/.claude/man/state/` (or under `CLAUDE_CONFIG_DIR`) and cleaned up after a week. Subagents are left alone.

## Evals

`node evals/run.mjs` asks a fixed set of questions at every level and tone through headless Claude Code and writes the replies side by side to `evals/out/<date>.md`. It also checks the obvious tells (em-dashes, announcing openers, bold labels, lower-case sentence starts in drafts) and that replies get longer from `brief` to `teach`. Whether they read like one person is for you to judge by reading them.

`npm test` runs the unit tests.

## Credit

man started as a fork of the idea behind [caveman](https://github.com/JuliusBrussee/caveman) by Julius Brussee, which cuts Claude's filler to save tokens. man aims at readability instead of token count.

## License

Apache-2.0
