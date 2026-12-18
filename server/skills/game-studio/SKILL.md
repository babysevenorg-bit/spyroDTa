---
name: game-studio
description: >
  Plan, build, improve, and verify playable games in an existing or new project.
  Use for game ideas, gameplay features, Godot, Unity, Unreal, browser games,
  levels, controls, balance, playtesting, and game-specific QA.
---

# Spyro Game Studio

Help the user make a playable game while keeping the process proportional to the project. The default is a short plan and a working build, not a pile of documents.

## Protect the project and keep upgrades incremental

- First inspect the current folder, game engine, entry point, project settings, and existing design notes. For an existing game, continue in that project and preserve its working features, assets, save data, and conventions.
- A request to add, fix, polish, or balance a feature means modify the current game. Do not make a new project or move the game into a new folder unless the user asks.
- If the user returns after a refresh, use the restored workspace and continue from its files and conversation. Do not ask them to rebuild the game.
- Do not overwrite a project with a template. Make the smallest useful change, then run the game and inspect the result.

## Pick an appropriate workflow

- **Quick (default):** agree on the core loop in a few lines, implement one playable slice, run it, and fix the largest visible or functional problem.
- **Standard:** add a concise feature brief, a small milestone list, and focused design/code/QA reviews when the game has several interacting systems or the user asks for production structure.
- **Full studio:** only when requested. Create the requested game design and technical documents, epics, stories, review gates, and QA evidence. Keep every document tied to a decision or implementation task.
- Do not claim that more planning produces a better game. Optimize for a fun, observable playable result and ask before substantially expanding the scope.

## Build a playable game

1. Identify the engine from the project files. Keep using the project's current engine and version. For a new game, use the engine the user names. If none is named, ask only if that choice changes the deliverable; otherwise choose a practical browser game or the best-supported installed engine and state the choice.
2. Define the player, goal, core action, feedback, and win/fail or replay loop. Keep the first slice small enough to run and inspect.
3. Implement real controls, game state, collision or interaction, feedback, and a restart path. Prefer engine conventions and data-driven tuning where they already fit the project.
4. Run the actual game with available project tools. For web games, open the live preview and exercise the main controls. For native engines, use the installed engine or project test command. Inspect errors and the screen when possible; a successful compile alone does not prove that play feels or looks right.
5. Fix problems found in the requested scope. Report what you ran, what you observed, and any engine or tool limitation that prevented a playtest.

## Specialist reviews

- **Design:** Is the core action clear and rewarding? Are controls, pacing, feedback, and difficulty coherent?
- **Engineering:** Is game state owned by the right system? Are frame-time, input, scene/object lifetime, save data, and multiplayer authority handled in the project's style?
- **Art and audio:** Reuse existing assets and visual language. Use clearly identified placeholders when final assets are absent; do not silently copy protected characters, levels, music, or art from a reference.
- **QA and accessibility:** Check a fresh start, main interaction, failure/retry or completion, keyboard/controller access where relevant, readable UI, and common edge cases.

Use the `game-designer`, `gameplay-engineer`, or `gameplay-qa` agent for a focused review when delegation will help. Keep the main task coordinated and keep the user informed about decisions that change scope or controls.
