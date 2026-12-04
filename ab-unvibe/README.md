# ab-unvibe

![unvibe banner](assets/banner.png)

Learning slides in a pane beside the chat while Claude Code works. Instead of only waiting, you learn: definitions, cheatsheets, quizzes and common mistakes.

## What it does

- Opens a pane named "Unvibe slides" when you send a message. A new slide shows every 45 seconds while Claude works.
- Four slide kinds: definition (with an "explain like I am 5" example), cheatsheet, quiz with 4 choices, common mistake.
- Remembers your quiz answers. A slide you got wrong comes back sooner. A slide you know comes back after 1, 3, 7, then 21 days.
- Stats screen: quiz score per topic and your 5 weakest items.
- Settings screen: seconds per slide, play mode, topics, and more.
- Task aware: when Claude runs a command that is in a deck, for example `git rebase`, that slide shows next.
- Generated slides (off by default, uses tokens): harder slides when you finish a deck, and extra slides for your weak points.

## Topics included

Claude Code, Docker, Git, Omarchy Linux, Python, Rust, Terminal and shell, TypeScript and React, Vim. Each has 30 slides.

## Install

In a terminal Claude Code session:

```
/plugin install ab-unvibe --marketplace AnandBhandari1/claude-mods
```

## Use

- Send any message. The pane opens by itself.
- `/unvibe` opens the pane by hand. `/unvibe stats` and `/unvibe settings` open those screens.
- `/unvibe why` opens the Why tab. Press "Explain the last turn" and Claude explains its last turn: the goal, the approach, why it picked that approach, the other options, and one thing to learn. It uses tokens, so it runs only when you press the button.
- `/unvibe off` turns it off: the pane stops opening by itself. `/unvibe on` turns it on again. The same switch is in Settings.
- Keys in the pane: 1 to 4 answer a quiz, g is "Got it", a is "Show again", n is next, b is back, p is pause.

## Your data

Settings, quiz history and your own decks are saved in `~/.claude/ab-unvibe/`. Nothing is sent anywhere. Generated slides use the model of your own Claude session.

## Add your own topic

Put a deck file in `~/.claude/ab-unvibe/decks/<id>.json`, then run `/unvibe`. The skill `unvibe-topic` in this mod writes one for you: ask Claude to "add an unvibe topic about <subject>".

Deck file shape:

```json
{
  "id": "docker",
  "title": "Docker",
  "match": ["Dockerfile"],
  "slides": [
    { "kind": "definition", "heading": "Image", "description": "...", "eli5": "...", "code": "optional" },
    { "kind": "cheatsheet", "heading": "Containers", "items": [{ "cmd": "docker ps", "does": "..." }] },
    { "kind": "quiz", "question": "...", "choices": ["a", "b", "c", "d"], "answer": 2, "explanation": "..." },
    { "kind": "mistake", "heading": "...", "mistake": "...", "fix": "...", "code": "optional" }
  ]
}
```

## Develop

```
claude plugin validate .
claude plugin test .
```

The mod API is in early access and can change between Claude Code versions.

## License

MIT
