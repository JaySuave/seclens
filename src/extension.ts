import * as vscode from 'vscode';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { runBanditScan } from './analyzer';
import { enrichIssueWithLLM } from './llm';
import { SidebarProvider } from './sidebarProvider';
import { SecurityIssue } from './types';
import { SecLensHoverProvider } from './hoverProvider';
import { waitForPriorityClear } from './analysisQueue';

// GLOBAL STATE
const globalIssues: SecurityIssue[] = [];

export function activate(context: vscode.ExtensionContext) {
    console.log('[SecLens] Extension Activating...');
    // Load environment variables, prefer workspace .env, then fall back to extension root (useful in extension dev host)
    try {
        const folders = vscode.workspace.workspaceFolders;
        const workspaceEnv = folders && folders.length ? path.join(folders[0].uri.fsPath, '.env') : undefined;
        const extensionEnv = path.join(context.extensionUri.fsPath, '.env');
        const candidatePaths = [workspaceEnv, extensionEnv].filter(Boolean) as string[];

        let loadedPath: string | undefined;
        for (const envPath of candidatePaths) {
            const result = dotenv.config({ path: envPath });
            if (!result.error) {
                loadedPath = envPath;
                break;
            }
        }

        if (loadedPath) {
            console.log('[SecLens] .env loaded from', loadedPath);
        } else {
            console.warn('[SecLens] .env not found in workspace or extension root');
        }
    } catch (e) {
        console.warn('[SecLens] .env not loaded:', e);
    }
    const outputChannel = vscode.window.createOutputChannel('SecLens');
    const diagnosticCollection = vscode.languages.createDiagnosticCollection('seclens');
    
    // 2. Instantiate Sidebar Provider
    const sidebarProvider = new SidebarProvider(context.extensionUri, diagnosticCollection);
    
    // 3. REGISTER HOVER PROVIDER
    const hoverProvider = vscode.languages.registerHoverProvider(
        { scheme: 'file', language: 'python' }, 
        new SecLensHoverProvider(globalIssues)
    );
    context.subscriptions.push(hoverProvider);

    // 4. REGISTER HOVER LINK COMMAND
    // apply smart fix
    const hoverLinkCommand = vscode.commands.registerCommand('seclens.applyFixFromHover', async (args) => {
        if (args && typeof args.index === 'number') {
            const issue = globalIssues[args.index];
            if (issue) {
                // Focus the sidebar for context (optional but nice UX)
                vscode.commands.executeCommand('seclens.view.focus');
                
                // Call the Public method on SidebarProvider to run the fix
                await sidebarProvider.applyFixToEditor(issue);
            }
        }
    });
    context.subscriptions.push(hoverLinkCommand);

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('seclens.view', sidebarProvider),
        outputChannel,
        diagnosticCollection
    );

    // 5. Scan Command
    let scanDisposable = vscode.commands.registerCommand('seclens.scanProject', async () => {
        console.log('[SecLens] Command: scanProject triggered');
        
        // A. Resolve Path
        const folders = vscode.workspace.workspaceFolders;
        if (!folders) { 
            vscode.window.showErrorMessage('SecLens: Open a folder first.');
            return; 
        }
        const rootPath = folders[0].uri.fsPath;

        // B. Run Bandit
        vscode.window.showInformationMessage('SecLens: Running Bandit...');
        try {
            const issues = await runBanditScan(rootPath);
            console.log(`[SecLens] Scan complete. Found ${issues.length} issues.`);

            // --- SYNC GLOBAL STATE ---
            // The HoverProvider sees this update immediately.
            globalIssues.length = 0;
            globalIssues.push(...issues);

            if (issues.length === 0) {
                vscode.window.showInformationMessage('Clean scan! No issues found.');
                sidebarProvider.updateIssues([]);
                diagnosticCollection.clear();
                return;
            }

            // Force Sidebar Open
            try {
                await vscode.commands.executeCommand('seclens.view.focus');
                await new Promise(resolve => setTimeout(resolve, 500)); 
            } catch (e) {
                console.error('[SecLens] Could not focus view:', e);
            }

            // Update Sidebar & Diagnostics
            sidebarProvider.updateIssues(issues);
            updateDiagnostics(issues, diagnosticCollection, rootPath);

            // C. Run LLM Analysis
            const config = vscode.workspace.getConfiguration('seclens');
            const maxIssues = Number(config.get('maxIssues') || 50);
            const issuesToAnalyze = issues.slice(0, maxIssues);

            console.log('[SecLens] Starting LLM Loop...');
            
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: "SecLens: AI Analyzing...",
                cancellable: false
            }, async (progress) => {
                for (const [index, issue] of issuesToAnalyze.entries()) {
                    await waitForPriorityClear();
                    const msg = `Analyzing ${index + 1}/${issuesToAnalyze.length}: ${path.basename(issue.file)}`;
                    progress.report({ message: msg });
                    
                    try {
                        // NOTE: This modifies the 'issue' object in-place.
                        // Since 'globalIssues' holds references to these same objects,
                        // the Hover text will AUTOMATICALLY update with the fix/description!
                        await enrichIssueWithLLM(issue);
                    } catch (err) {
                        console.error(`[SecLens] LLM Error on ${issue.file}:`, err);
                    }
                    
                    sidebarProvider.updateIssues(issuesToAnalyze);
                }
            });
            
            console.log('[SecLens] LLM Loop Finished.');
            updateDiagnostics(issuesToAnalyze, diagnosticCollection, rootPath);

        } catch (err) {
            console.error('[SecLens] Critical Error:', err);
            vscode.window.showErrorMessage(`Scan failed: ${err}`);
        }
    });

    context.subscriptions.push(scanDisposable);
    console.log('[SecLens] Activation Complete.');
}

function updateDiagnostics(issues: SecurityIssue[], collection: vscode.DiagnosticCollection, rootPath: string) {
    const diagnosticMap = new Map<string, vscode.Diagnostic[]>();

    issues.forEach(issue => {
        const absPath = path.isAbsolute(issue.file) ? issue.file : path.join(rootPath, issue.file);
        const line = Math.max(0, issue.line - 1);
        
        let severity = vscode.DiagnosticSeverity.Warning;
        if (issue.severity === 'HIGH') severity = vscode.DiagnosticSeverity.Error;

        const range = new vscode.Range(line, 0, line, 100);

        const message = `${issue.title} (${issue.raw_tool_id})`; 

        const diag = new vscode.Diagnostic(range, message, severity);        
        diag.source = 'SecLens';
        
        if (!diagnosticMap.has(absPath)) diagnosticMap.set(absPath, []);
        diagnosticMap.get(absPath)?.push(diag);
    });

    collection.clear();
    diagnosticMap.forEach((diags, file) => {
        collection.set(vscode.Uri.file(file), diags);
    });
}

export function deactivate() { }
