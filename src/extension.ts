import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';

type CopyResult = {
    copied: string[];
    missing: string[];
    skipped: string[];
    failed: { relativePath: string; message: string }[];
};

export function activate(context: vscode.ExtensionContext) {
    const disposable = vscode.commands.registerCommand('quick-worktree.createWorktree', async () => {
        // Get the current workspace folder (git repository)
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders || workspaceFolders.length === 0) {
            vscode.window.showErrorMessage('No workspace folder open. Please open a git repository first.');
            return;
        }

        const repoPath = workspaceFolders[0].uri.fsPath;

        // Check if it's a git repository
        try {
            await execGit(['rev-parse', '--git-dir'], repoPath);
        } catch {
            vscode.window.showErrorMessage('Current workspace is not a git repository.');
            return;
        }

        const configuredCopyPaths = getConfiguredCopyPaths(repoPath);
        if (!configuredCopyPaths) {
            return;
        }

        // Prompt for branch name
        const branchName = await vscode.window.showInputBox({
            prompt: 'Enter the new branch name',
            placeHolder: 'feature/my-new-feature',
            validateInput: (value) => {
                if (!value || value.trim() === '') {
                    return 'Branch name cannot be empty';
                }
                if (/\s/.test(value)) {
                    return 'Branch name cannot contain spaces';
                }
                return null;
            }
        });

        if (!branchName) {
            return; // User cancelled
        }

        // Create worktree path in home directory
        const homeDir = os.homedir();
        const worktreePath = path.join(homeDir, branchName);

        try {
            let copyResult: CopyResult = createEmptyCopyResult();

            // Show progress
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Creating worktree for branch "${branchName}"...`,
                cancellable: false
            }, async (progress) => {
                // Run git worktree add -b <branch> <path>
                progress.report({ message: 'Adding worktree' });
                await execGit(['worktree', 'add', '-b', branchName, worktreePath], repoPath);

                if (configuredCopyPaths.length > 0) {
                    progress.report({ message: 'Copying configured paths' });
                    copyResult = await copyConfiguredPaths(repoPath, worktreePath, configuredCopyPaths);
                }
            });

            showCopyWarnings(copyResult);

            const copiedSuffix = copyResult.copied.length > 0
                ? ` Copied ${copyResult.copied.length} configured path(s).`
                : '';

            vscode.window.showInformationMessage(
                `Worktree created at ${worktreePath}.${copiedSuffix}`,
                'Open in New Window'
            ).then(selection => {
                if (selection === 'Open in New Window') {
                    // Open the new worktree in a new VS Code window
                    const uri = vscode.Uri.file(worktreePath);
                    vscode.commands.executeCommand('vscode.openFolder', uri, true);
                }
            });

        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`Failed to create worktree: ${errorMessage}`);
        }
    });

    context.subscriptions.push(disposable);
}

function getConfiguredCopyPaths(repoPath: string): string[] | undefined {
    const configuration = vscode.workspace.getConfiguration('quick-worktree', vscode.Uri.file(repoPath));
    const configuredPaths = configuration.get<unknown[]>('copyPaths', []);
    const validPaths: string[] = [];
    const seenPaths = new Set<string>();
    const invalidPaths: string[] = [];

    if (!Array.isArray(configuredPaths)) {
        vscode.window.showErrorMessage('quick-worktree.copyPaths must be an array of relative paths.');
        return undefined;
    }

    for (const configuredPath of configuredPaths) {
        if (typeof configuredPath !== 'string') {
            invalidPaths.push(String(configuredPath));
            continue;
        }

        const trimmedPath = configuredPath.trim();
        if (!trimmedPath) {
            continue;
        }

        const normalizedPath = path.normalize(trimmedPath);
        const resolvedPath = path.resolve(repoPath, normalizedPath);
        const relativeToRepo = path.relative(repoPath, resolvedPath);
        const escapesRepo = !relativeToRepo
            || relativeToRepo === '..'
            || relativeToRepo.startsWith(`..${path.sep}`)
            || path.isAbsolute(relativeToRepo);

        if (path.isAbsolute(trimmedPath) || escapesRepo || trimmedPath.includes('\0')) {
            invalidPaths.push(configuredPath);
            continue;
        }

        if (!seenPaths.has(normalizedPath)) {
            validPaths.push(normalizedPath);
            seenPaths.add(normalizedPath);
        }
    }

    if (invalidPaths.length > 0) {
        vscode.window.showErrorMessage(
            `Invalid quick-worktree.copyPaths value(s): ${invalidPaths.join(', ')}. Use workspace-relative paths only.`
        );
        return undefined;
    }

    return validPaths;
}

function createEmptyCopyResult(): CopyResult {
    return {
        copied: [],
        missing: [],
        skipped: [],
        failed: []
    };
}

async function copyConfiguredPaths(sourceRoot: string, targetRoot: string, relativePaths: string[]): Promise<CopyResult> {
    const result = createEmptyCopyResult();

    for (const relativePath of relativePaths) {
        const sourcePath = path.resolve(sourceRoot, relativePath);
        const targetPath = path.resolve(targetRoot, relativePath);

        try {
            const copied = await copyPath(sourcePath, targetPath);
            if (copied) {
                result.copied.push(relativePath);
            } else {
                result.skipped.push(relativePath);
            }
        } catch (error) {
            if (isNodeError(error) && error.code === 'ENOENT') {
                result.missing.push(relativePath);
            } else {
                const message = error instanceof Error ? error.message : String(error);
                result.failed.push({ relativePath, message });
            }
        }
    }

    return result;
}

async function copyPath(sourcePath: string, targetPath: string): Promise<boolean> {
    const stats = await fs.promises.lstat(sourcePath);

    if (stats.isDirectory()) {
        await fs.promises.mkdir(targetPath, { recursive: true });
        const entries = await fs.promises.readdir(sourcePath);

        for (const entry of entries) {
            await copyPath(path.join(sourcePath, entry), path.join(targetPath, entry));
        }

        return true;
    }

    if (stats.isFile()) {
        await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.promises.copyFile(sourcePath, targetPath);
        return true;
    }

    if (stats.isSymbolicLink()) {
        await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
        const linkTarget = await fs.promises.readlink(sourcePath);

        try {
            await fs.promises.unlink(targetPath);
        } catch (error) {
            if (!isNodeError(error) || error.code !== 'ENOENT') {
                throw error;
            }
        }

        await fs.promises.symlink(linkTarget, targetPath);
        return true;
    }

    return false;
}

function showCopyWarnings(copyResult: CopyResult) {
    const warnings: string[] = [];

    if (copyResult.missing.length > 0) {
        warnings.push(`missing: ${copyResult.missing.join(', ')}`);
    }

    if (copyResult.skipped.length > 0) {
        warnings.push(`unsupported: ${copyResult.skipped.join(', ')}`);
    }

    if (copyResult.failed.length > 0) {
        const failedPaths = copyResult.failed.map(item => `${item.relativePath} (${item.message})`);
        warnings.push(`failed: ${failedPaths.join(', ')}`);
    }

    if (warnings.length > 0) {
        vscode.window.showWarningMessage(`Worktree created, but some configured paths were not copied: ${warnings.join('; ')}`);
    }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
    return error instanceof Error && 'code' in error;
}

function execGit(args: string[], cwd: string): Promise<string> {
    return new Promise((resolve, reject) => {
        cp.execFile('git', args, { cwd }, (error, stdout, stderr) => {
            if (error) {
                reject(new Error(stderr || error.message));
            } else {
                resolve(stdout);
            }
        });
    });
}

export function deactivate() {}
