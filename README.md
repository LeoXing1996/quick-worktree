# Quick Worktree

Quick Worktree is a VS Code extension for creating Git worktrees from the command palette and opening them in a new VS Code window.

## Features

- Creates a new branch and Git worktree from the active workspace.
- Places the worktree under your home directory using the branch name as the path.
- Optionally copies configured files or directories from the source workspace into the new worktree.
- Offers to open the new worktree in a separate VS Code window after creation.

## Usage

1. Open a Git repository in VS Code.
2. Run `Quick Worktree: Create New Worktree` from the command palette.
3. Enter a branch name, for example `feature/add-login`.
4. After creation, choose `Open in New Window` if you want to switch to the new worktree.

The extension runs:

```sh
git worktree add -b <branch-name> <home-directory>/<branch-name>
```

Branch names cannot be empty or contain whitespace.

## Copying Files Into New Worktrees

Configure `quick-worktree.copyPaths` in the upstream workspace settings to copy local-only files after the worktree is created.

Example `.vscode/settings.json`:

```json
{
  "quick-worktree.copyPaths": [
    ".env",
    ".vscode/settings.json"
  ]
}
```

Each entry must be a workspace-relative path. Files, directories, and symbolic links are supported. Paths outside the source workspace are rejected. Missing paths produce a warning but do not roll back the created worktree.

## Development

Install dependencies:

```sh
npm install
```

Compile the extension:

```sh
npm run compile
```

Run TypeScript in watch mode:

```sh
npm run watch
```

Package the extension:

```sh
vsce package --no-dependencies
```

## Notes

Generated files live in `out/`. Packaged extension artifacts use the `quick-worktree-<version>.vsix` naming pattern.
