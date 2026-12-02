---
name: unvibe-topic
description: Add or extend a topic deck for the ab-unvibe learning slides mod. Use when the user says "add an unvibe topic", "new unvibe deck", "add slides about X to unvibe", or wants more slides in an existing unvibe topic.
---

# unvibe-topic

Writes a deck file that the ab-unvibe mod shows in its slides pane.

## Steps

1. Ask the topic name and an optional focus, if the user did not give them.
2. Check facts first. For tools that change often, read the official docs.
3. Plan about 30 slides in a good learning order: about 12 definition, 7 cheatsheet, 8 quiz, 3 mistake.
4. Show the slide titles to the user and ask to save.
5. On yes, write `~/.claude/ab-unvibe/decks/<id>.json`. The `id` is lowercase with hyphens and matches the file name.
6. Tell the user to run `/unvibe` so the pane loads the new deck.

To add slides to a topic that ships with the mod, write a file with the same `id`. Its slides are added after the shipped ones.

## Deck file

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

`match` lists file names that mark a project for this topic. It can be empty.

## Slide rules

- Simple plain English. Short sentences. Text must fit one slide in large text.
- `definition`: one heading, a description, and `eli5` (explain like I am 5, with a real-life example).
- `cheatsheet`: 4 to 6 items, each with `cmd` and `does`.
- `quiz`: exactly 4 choices. `answer` is the 0-based index of the right one. Spread the right index over 0, 1, 2, 3.
- `mistake`: the mistake and the right way.
- Every fact and command must be correct. A slide that does not follow the shape is skipped by the mod.
