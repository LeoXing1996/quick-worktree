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

type WorktreeTarget = {
    branchName: string;
    remoteRef?: string;
    mode: 'new' | 'local' | 'remote';
};

type BranchQuickPickItem = vscode.QuickPickItem & {
    target?: WorktreeTarget;
    existingWorktreePath?: string;
};

type LocalBranch = {
    name: string;
    worktreePath?: string;
};

type RemoteBranch = {
    name: string;
    localName: string;
};

export function activate(context: vscode.ExtensionContext) {
    const createWorktreeCommand = vscode.commands.registerCommand(
        'quick-worktree.createWorktree',
        () => createWorktree(false)
    );
    const createWorktreeAtCustomLocationCommand = vscode.commands.registerCommand(
        'quick-worktree.createWorktreeAtCustomLocation',
        () => createWorktree(true)
    );

    context.subscriptions.push(createWorktreeCommand, createWorktreeAtCustomLocationCommand);
}

async function createWorktree(alwaysChooseLocation: boolean): Promise<void> {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
        vscode.window.showErrorMessage('No workspace folder open. Please open a git repository first.');
        return;
    }

    const repoPath = workspaceFolders[0].uri.fsPath;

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

    try {
        const target = await selectWorktreeTarget(repoPath, alwaysChooseLocation);
        if (!target) {
            return;
        }

        const worktreePath = await chooseWorktreePath(
            getDefaultWorktreePath(target.branchName),
            alwaysChooseLocation
        );
        if (!worktreePath) {
            return;
        }

        let copyResult: CopyResult = createEmptyCopyResult();

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Creating worktree for branch "${target.branchName}"...`,
            cancellable: false
        }, async (progress) => {
            progress.report({ message: 'Adding worktree' });
            await execGit(getWorktreeAddArgs(target, worktreePath), repoPath);

            if (configuredCopyPaths.length > 0) {
                progress.report({ message: 'Copying configured paths' });
                copyResult = await copyConfiguredPaths(repoPath, worktreePath, configuredCopyPaths);
            }
        });

        showCopyWarnings(copyResult);

        const copiedSuffix = copyResult.copied.length > 0
            ? ` Copied ${copyResult.copied.length} configured path(s).`
            : '';
        const selection = await vscode.window.showInformationMessage(
            `Worktree created at ${worktreePath}.${copiedSuffix}`,
            'Open in New Window'
        );
        if (selection === 'Open in New Window') {
            await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(worktreePath), true);
        }
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        vscode.window.showErrorMessage(`Failed to create worktree: ${errorMessage}`);
    }
}

async function selectWorktreeTarget(
    repoPath: string,
    alwaysChooseLocation: boolean
): Promise<WorktreeTarget | undefined> {
    const [localBranches, remoteBranches] = await Promise.all([
        getLocalBranches(repoPath),
        getRemoteBranches(repoPath)
    ]);
    const localBranchNames = new Set(localBranches.map(branch => branch.name));
    const remoteOnlyBranches = remoteBranches.filter(branch => !localBranchNames.has(branch.localName));
    const items: BranchQuickPickItem[] = [
        {
            label: '$(add) Create new branch...',
            description: alwaysChooseLocation
                ? 'Create a branch and choose location'
                : 'Create a branch and worktree',
            alwaysShow: true,
            target: { branchName: '', mode: 'new' }
        }
    ];

    if (localBranches.length > 0) {
        items.push({ label: 'Local branches', kind: vscode.QuickPickItemKind.Separator });
        items.push(...localBranches.map(branch => {
            const worktreePath = branch.worktreePath;
            return {
                label: `$(git-branch) ${branch.name}`,
                description: worktreePath
                    ? 'In use'
                    : getWorktreePathDescription(branch.name, alwaysChooseLocation),
                detail: worktreePath ? `Checked out at ${worktreePath}` : undefined,
                target: { branchName: branch.name, mode: 'local' as const },
                existingWorktreePath: worktreePath
            };
        }));
    }

    if (remoteOnlyBranches.length > 0) {
        items.push({ label: 'Remote branches', kind: vscode.QuickPickItemKind.Separator });
        items.push(...remoteOnlyBranches.map(branch => ({
            label: `$(cloud) ${branch.name}`,
            description: `Creates local ${branch.localName}`,
            detail: getWorktreePathDescription(branch.localName, alwaysChooseLocation),
            target: {
                branchName: branch.localName,
                remoteRef: branch.name,
                mode: 'remote' as const
            }
        })));
    }

    const selected = await vscode.window.showQuickPick(items, {
        title: alwaysChooseLocation ? 'Create Worktree at Custom Location' : 'Create Worktree',
        placeHolder: 'Select an existing branch or create a new one',
        matchOnDescription: true,
        matchOnDetail: true
    });

    if (!selected?.target) {
        return undefined;
    }

    if (selected.existingWorktreePath) {
        const action = await vscode.window.showInformationMessage(
            `Branch "${selected.target.branchName}" is already checked out at ${selected.existingWorktreePath}.`,
            'Open Worktree'
        );
        if (action === 'Open Worktree') {
            await vscode.commands.executeCommand(
                'vscode.openFolder',
                vscode.Uri.file(selected.existingWorktreePath),
                true
            );
        }
        return undefined;
    }

    if (selected.target.mode === 'new') {
        const branchName = await promptForNewBranchName(repoPath);
        return branchName ? { branchName, mode: 'new' } : undefined;
    }

    return selected.target;
}

function getWorktreePathDescription(branchName: string, alwaysChooseLocation: boolean): string {
    return alwaysChooseLocation
        ? 'Choose location after selecting branch'
        : formatHomePath(getDefaultWorktreePath(branchName));
}

async function getLocalBranches(repoPath: string): Promise<LocalBranch[]> {
    const output = await execGit([
        'for-each-ref',
        '--format=%(refname:short)%00%(worktreepath)',
        'refs/heads'
    ], repoPath);

    return output
        .split('\n')
        .filter(Boolean)
        .map(line => {
            const [name, worktreePath] = line.split('\0');
            return { name, worktreePath: worktreePath || undefined };
        })
        .sort((left, right) => left.name.localeCompare(right.name));
}

async function getRemoteBranches(repoPath: string): Promise<RemoteBranch[]> {
    const output = await execGit([
        'for-each-ref',
        '--format=%(refname:short)%00%(symref)',
        'refs/remotes'
    ], repoPath);

    return output
        .split('\n')
        .filter(Boolean)
        .map(line => {
            const [name, symref] = line.split('\0');
            return { name, symref };
        })
        .filter(branch => !branch.symref && branch.name.includes('/'))
        .map(branch => ({
            name: branch.name,
            localName: branch.name.slice(branch.name.indexOf('/') + 1)
        }))
        .sort((left, right) => left.name.localeCompare(right.name));
}

async function promptForNewBranchName(repoPath: string): Promise<string | undefined> {
    const branchName = await vscode.window.showInputBox({
        title: 'Create New Branch',
        prompt: 'Enter the new branch name',
        placeHolder: 'feature/my-new-feature',
        validateInput: async (value) => {
            const trimmedValue = value.trim();
            if (!trimmedValue) {
                return 'Branch name cannot be empty';
            }
            if (!await isValidBranchName(repoPath, trimmedValue)) {
                return 'Enter a valid Git branch name';
            }
            if (await branchExists(repoPath, trimmedValue)) {
                return `Branch "${trimmedValue}" already exists`;
            }
            return null;
        }
    });

    return branchName?.trim();
}

async function branchExists(repoPath: string, branchName: string): Promise<boolean> {
    try {
        await execGit(['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`], repoPath);
        return true;
    } catch {
        return false;
    }
}

async function isValidBranchName(repoPath: string, branchName: string): Promise<boolean> {
    try {
        await execGit(['check-ref-format', '--branch', branchName], repoPath);
        return true;
    } catch {
        return false;
    }
}

async function chooseWorktreePath(defaultPath: string, alwaysChooseLocation: boolean): Promise<string | undefined> {
    const defaultPathExists = fs.existsSync(defaultPath);
    if (!alwaysChooseLocation && !defaultPathExists) {
        return defaultPath;
    }

    if (defaultPathExists) {
        vscode.window.showWarningMessage(`The default worktree path already exists: ${defaultPath}`);
    }
    let suggestedPath = defaultPathExists ? `${defaultPath}-worktree` : defaultPath;

    while (true) {
        const selectedUri = await vscode.window.showSaveDialog({
            title: 'Choose Worktree Location',
            defaultUri: vscode.Uri.file(suggestedPath),
            saveLabel: 'Create Worktree Here'
        });
        if (!selectedUri) {
            return undefined;
        }
        if (!fs.existsSync(selectedUri.fsPath)) {
            return selectedUri.fsPath;
        }

        vscode.window.showErrorMessage(`The selected path already exists: ${selectedUri.fsPath}`);
        suggestedPath = `${selectedUri.fsPath}-worktree`;
    }
}

function getDefaultWorktreePath(branchName: string): string {
    return path.join(os.homedir(), branchName);
}

function formatHomePath(filePath: string): string {
    const relativePath = path.relative(os.homedir(), filePath);
    return relativePath && !relativePath.startsWith('..')
        ? path.join('~', relativePath)
        : filePath;
}

function getWorktreeAddArgs(target: WorktreeTarget, worktreePath: string): string[] {
    if (target.mode === 'new') {
        return ['worktree', 'add', '-b', target.branchName, worktreePath];
    }
    if (target.mode === 'remote' && target.remoteRef) {
        return ['worktree', 'add', '--track', '-b', target.branchName, worktreePath, target.remoteRef];
    }
    return ['worktree', 'add', worktreePath, target.branchName];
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
