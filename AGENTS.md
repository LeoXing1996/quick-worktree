# Repository Guidelines

## Project Structure & Module Organization

This repository is a small VS Code extension for creating Git worktrees from the command palette. Source code lives in `src/`, with the activation entry point in `src/extension.ts`. Compiled JavaScript and source maps are emitted to `out/`; treat this as generated output. `package.json` defines the extension manifest, contributed command, and npm scripts. `tsconfig.json` controls the TypeScript build. `quick-worktree-*.vsix` files are packaged artifacts and should only change when intentionally repackaging the extension.

## Build, Test, and Development Commands

- `npm install`: install dependencies from `package-lock.json`.
- `npm run compile`: run `tsc -p ./` and emit compiled files into `out/`.
- `npm run watch`: run TypeScript in watch mode while developing.
- `npm run vscode:prepublish`: compile before packaging or publishing.
- `npm run lint`: runs `eslint src --ext ts`; ensure ESLint and its config are present before relying on it.

For manual testing, open the project in VS Code, launch an Extension Development Host, and run `Quick Worktree: Create New Worktree` from the command palette inside a Git repository workspace.

## Coding Style & Naming Conventions

Use TypeScript with `strict` mode. Follow the existing style in `src/extension.ts`: 4-space indentation, single quotes, semicolons, and clear async control flow. Use camelCase for variables and functions, PascalCase only for types/classes, and VS Code command IDs in dotted lowercase form such as `quick-worktree.createWorktree`. Keep user-facing messages short and actionable.

Avoid hand-editing `out/`, `node_modules/`, or packaged `.vsix` files. Make source changes in `src/` and regenerate outputs with the build command when needed.

## Testing Guidelines

There is no automated test suite in this checkout. At minimum, run `npm run compile` before submitting changes. For behavior changes, manually verify success, cancellation, invalid branch names, non-Git workspaces, and existing branch/worktree error paths. If adding tests, place them under `src/test/` or `test/` and use `*.test.ts` naming.

## Commit & Pull Request Guidelines

This checkout does not expose usable Git history, so use concise imperative commit subjects such as `Add worktree path validation`. Pull requests should include a short behavior summary, manual verification steps, and screenshots only when UI messages or VS Code prompts change.

## Security & Configuration Tips

This extension executes Git commands in the active workspace. Validate all user input before passing it to child processes, and prefer argument-based APIs such as `spawn` or `execFile` for new command execution paths.
