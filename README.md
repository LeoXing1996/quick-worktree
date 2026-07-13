# Quick Worktree

Quick Worktree is a VS Code extension for creating Git worktrees from the command palette and opening them in a new VS Code window.

## Features

- Creates a Git worktree from a new, existing local, or remote branch.
- Places the worktree under your home directory using the branch name as the path.
- Optionally copies configured files or directories from the source workspace into the new worktree.
- Offers to open the new worktree in a separate VS Code window after creation.

## Usage

1. Open a Git repository in VS Code.
2. Run `Quick Worktree: Create Worktree` from the command palette.
3. Select an existing branch or choose `Create new branch...`.
4. After creation, choose `Open in New Window` if you want to switch to the new worktree.

To choose a worktree directory for a single creation, run `Quick Worktree: Create Worktree at Custom Location`. The regular command continues to use the default path without prompting.

For a new branch, the extension runs:

```sh
git worktree add -b <branch-name> <home-directory>/<branch-name>
```

For an existing local branch, it runs:

```sh
git worktree add <home-directory>/<branch-name> <branch-name>
```

Remote-only branches are created locally as tracking branches. Branches already checked out in another worktree are shown as in use and can be opened from the branch picker.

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
