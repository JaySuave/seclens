import * as vscode from 'vscode';
import * as path from 'path';
import { getWebviewContent } from './panel';
import { SecurityIssue } from './types';
import { enrichIssueWithLLM } from './llm';
import { requestPriority, clearPriority } from './analysisQueue';

// Define Sort Types
export type SortField = 'severity' | 'line';
export type SortDirection = 'asc' | 'desc' | 'none';

export interface SortState {
    field: SortField;
    direction: SortDirection;
}

export class SidebarProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'seclens.view';
    private _view?: vscode.WebviewView;
    private _issues: SecurityIssue[] = [];

    // Default Sort State
    private _sortState: SortState = { field: 'severity', direction: 'none' };

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly _diagnosticCollection: vscode.DiagnosticCollection
    ) { }

    public resolveWebviewView(webviewView: vscode.WebviewView) {
        this._view = webviewView;
        webviewView.webview.options = { enableScripts: true };

        // Initial Render
        this.render();

        // Handle Messages from UI
        webviewView.webview.onDidReceiveMessage(async (data) => {
            if (data.command === 'openFile') {
                await this.openFile(data.file, data.line);
            } 
            else if (data.command === 'smartFix') {
                // IMPORTANT: Use sorted list to find the correct issue by index
                const issue = this.getSortedIssues()[data.index];
                if (issue) await this.generateSmartFix(issue);
            } 
            else if (data.command === 'applyFix') {
                const issue = this.getSortedIssues()[data.index];
                if (issue) await this.applyFixToEditor(issue);
            }
            // NEW: Handle Sort Change
            else if (data.command === 'setSort') {
                this._sortState = { field: data.field, direction: data.direction };
                this.render();
            }
            // NEW: Handle Export
            else if (data.command === 'exportFile') {
                await this.exportIssuesForFile(data.file);
            }
        });
    }

    public updateIssues(issues: SecurityIssue[]) {
        this._issues = issues;
        this.render();
    }

    // --- RENDER & SORT HELPERS ---

    private render() {
        if (this._view) {
            const sortedIssues = this.getSortedIssues();
            // Pass the sort state to the panel so it can update button styles
            this._view.webview.html = getWebviewContent(sortedIssues, this._sortState);
        }
    }

    private getSortedIssues(): SecurityIssue[] {
        if (this._sortState.direction === 'none') {
            return [...this._issues];
        }

        const sorted = [...this._issues];
        const { field, direction } = this._sortState;
        const modifier = direction === 'asc' ? 1 : -1;
        const severityRank = { 'HIGH': 3, 'MEDIUM': 2, 'LOW': 1 };

        sorted.sort((a, b) => {
            if (field === 'severity') {
                const rankA = severityRank[a.severity] || 0;
                const rankB = severityRank[b.severity] || 0;
                if (rankA === rankB) return a.line - b.line;
                return (rankA - rankB) * modifier;
            } 
            else if (field === 'line') {
                return (a.line - b.line) * modifier;
            }
            return 0;
        });

        return sorted;
    }

    // --- EXPORT LOGIC ---

    private async exportIssuesForFile(targetFile: string) {
        const fileIssues = this._issues.filter(i => i.file === targetFile);

        if (fileIssues.length === 0) {
            vscode.window.showErrorMessage('No issues found for this file.');
            return;
        }

        const exportData = fileIssues.map(issue => {
            const ciaArray: string[] = [];
            if (issue.cia_impact?.confidentiality === 'High') ciaArray.push('Confidentiality');
            if (issue.cia_impact?.integrity === 'High') ciaArray.push('Integrity');
            if (issue.cia_impact?.availability === 'High') ciaArray.push('Availability');

            return {
                file: path.basename(issue.file),
                line: issue.line,
                severity: issue.severity,
                cwe: issue.cwe || "Unknown",
                cia: ciaArray,
                explanation: issue.description || "",
                suggested_fix: issue.suggested_fix || "",
                raw_tool: "Bandit"
            };
        });

        const uri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(`${path.basename(targetFile)}_report.json`),
            filters: { 'JSON': ['json'] }
        });

        if (uri) {
            const fs = require('fs');
            fs.writeFileSync(uri.fsPath, JSON.stringify(exportData, null, 2));
            vscode.window.showInformationMessage(`Exported ${fileIssues.length} issues.`);
        }
    }

    // --- SMART CONTEXT LOGIC ---

    private async generateSmartFix(issue: SecurityIssue) {
        console.log(`[SecLens][SmartFix] START for file: ${issue.file}, line: ${issue.line}`);
        console.log('[SecLens][SmartFix] Caller: sidebar smartFix command');

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `SecLens: Analyzing ${path.basename(issue.file)}...`,
            cancellable: false
        }, async () => {
            requestPriority();
            try {
                const doc = await this.getDocument(issue.file);
                if (!doc) {
                    console.error('[SecLens][SmartFix] Could not open document.');
                    return;
                }

                const errorLine = issue.line - 1; 

                // 1. EXTRACT IMPORTS
                console.log('[SecLens][SmartFix] Extracting imports...');
                const imports = this.extractPythonImports(doc);
                console.log(`[SecLens][SmartFix] Found imports: ${imports.split('\n').length} lines.`);

                // 2. EXTRACT FUNCTION
                console.log(`[SecLens][SmartFix] Looking for function context around line ${errorLine + 1}...`);
                let codeContext = this.extractPythonFunction(doc, errorLine);
                let contextType = "Function Scope";

                // 3. FALLBACK
                if (!codeContext) {
                    console.log('[SecLens][SmartFix] No function found. Using Fallback Window.');
                    contextType = "Surrounding Lines";
                    const start = Math.max(0, errorLine - 10);
                    const end = Math.min(doc.lineCount - 1, errorLine + 10);
                    codeContext = doc.getText(new vscode.Range(start, 0, end, 1000));
                } else {
                    console.log('[SecLens][SmartFix] Function Context found successfully.');
                }

                const augmentedContext = `
# IMPORTS
${imports}

# CONTEXT (${contextType})
${codeContext}
`;
                console.log(`[SecLens][SmartFix] Sending ${augmentedContext.length} chars to LLM.`);
                console.log('[SecLens][SmartFix] Augmented context:\n' + augmentedContext);

                const timeout = new Promise((_, reject) => 
                    setTimeout(() => reject(new Error("Request timed out")), 25000)
                );

                await Promise.race([
                    enrichIssueWithLLM(issue, augmentedContext, { smartFix: true }),
                    timeout
                ]);
                
                console.log('[SecLens][SmartFix] LLM returned successfully. Updating UI.');
                this.updateIssues(this._issues);

            } catch (e) {
                console.error('[SecLens][SmartFix] ERROR:', e);
                vscode.window.showErrorMessage(`Smart Fix failed: ${(e as Error).message}`);
                this.updateIssues(this._issues);
            } finally {
                clearPriority();
            }
        });
    }

    // --- APPLY FIX LOGIC ---

    public async applyFixToEditor(issue: SecurityIssue) {
        if (!issue.suggested_fix) return;

        try {
            const doc = await this.getDocument(issue.file);
            if (!doc) return;

            const editor = await vscode.window.showTextDocument(doc);
            const lineIndex = issue.line - 1;
            const replacement = this.getReplacementRange(doc, issue);
            
            // 1. INDENTATION FIX
            const originalLine = doc.lineAt(replacement.start.line);
            const indentMatch = originalLine.text.match(/^\s*/);
            const indent = indentMatch ? indentMatch[0] : '';

            const indentedFix = issue.suggested_fix
                .split('\n')
                .map((line) => {
                    if (line.trim() === '') return '';
                    return line.startsWith(' ') ? line : indent + line;
                })
                .join('\n');

            // 2. APPLY EDIT (fix + imports if needed)
            const success = await editor.edit(editBuilder => {
                if (issue.suggested_imports && issue.suggested_imports.length) {
                    const importInsertLine = this.getImportInsertLine(doc);
                    const missingImports = this.getMissingImports(doc, issue.suggested_imports);
                    if (missingImports.length) {
                        const importBlock = this.buildImportBlock(doc, importInsertLine, missingImports);
                        editBuilder.insert(new vscode.Position(importInsertLine, 0), importBlock);
                    }
                }
                editBuilder.replace(replacement, indentedFix);
            });

            if (success) {
                vscode.window.showInformationMessage('Fix applied successfully!');
                
                // 3. REMOVE SQUIGGLY LINE
                this.removeDiagnostic(doc.uri, lineIndex);
            }

        } catch (e) {
            console.error('[SecLens] Apply Error:', e);
            vscode.window.showErrorMessage(`Could not apply fix: ${(e as Error).message}`);
        }
    }

    private removeDiagnostic(uri: vscode.Uri, lineIndex: number) {
        const currentDiagnostics = this._diagnosticCollection.get(uri);
        if (!currentDiagnostics) return;

        const newDiagnostics = [];
        for (const diag of currentDiagnostics) {
            if (diag.range.start.line !== lineIndex) {
                newDiagnostics.push(diag);
            }
        }
        this._diagnosticCollection.set(uri, newDiagnostics);
    }

    // --- HELPERS ---

    private extractPythonImports(doc: vscode.TextDocument): string {
        const importLines: string[] = [];
        for (let i = 0; i < doc.lineCount; i++) {
            const line = doc.lineAt(i);
            const text = line.text.trim();
            if ((text.startsWith('import ') || text.startsWith('from ')) && line.firstNonWhitespaceCharacterIndex === 0) {
                importLines.push(line.text);
            }
        }
        return importLines.join('\n');
    }

    private extractPythonFunction(doc: vscode.TextDocument, lineIndex: number): string | null {
        let funcStartLine = -1;
        let baseIndent = 0;

        for (let i = lineIndex; i >= 0; i--) {
            const line = doc.lineAt(i);
            if (line.isEmptyOrWhitespace) continue;
            if (/^\s*(async\s+)?def\s+/.test(line.text)) {
                funcStartLine = i;
                baseIndent = line.firstNonWhitespaceCharacterIndex;
                break;
            }
        }

        if (funcStartLine === -1) return null;

        let funcEndLine = doc.lineCount - 1;
        for (let i = funcStartLine + 1; i < doc.lineCount; i++) {
            const line = doc.lineAt(i);
            if (line.isEmptyOrWhitespace) continue;
            if (line.firstNonWhitespaceCharacterIndex <= baseIndent) {
                funcEndLine = i - 1;
                break;
            }
        }
        
        console.log(`[SecLens][SmartFix] Function boundary detected: Lines ${funcStartLine+1}-${funcEndLine+1}`);
        return doc.getText(new vscode.Range(funcStartLine, 0, funcEndLine, 1000));
    }

    private getReplacementRange(doc: vscode.TextDocument, issue: SecurityIssue): vscode.Range {
        const baseLine = Math.max(0, issue.line - 1);
        const snippet = (issue.code_snippet || '').trim();
        const snippetLines = snippet ? snippet.split(/\r?\n/) : [];
        const windowStart = Math.max(0, baseLine - 5);
        const windowEnd = Math.min(doc.lineCount - 1, baseLine + 5);

        if (snippetLines.length > 0) {
            const candidate = this.findSnippetRange(doc, snippetLines, baseLine, windowStart, windowEnd);
            if (candidate) return candidate;
        }

        const fallbackLine = doc.lineAt(baseLine);
        return fallbackLine.range;
    }

    private findSnippetRange(
        doc: vscode.TextDocument,
        snippetLines: string[],
        baseLine: number,
        windowStart: number,
        windowEnd: number
    ): vscode.Range | null {
        const snippetText = snippetLines.join('\n').trim();
        const maxStart = Math.min(windowEnd, doc.lineCount - snippetLines.length);
        const startCandidates = [baseLine, ...Array.from({ length: maxStart - windowStart + 1 }, (_, i) => windowStart + i)]
            .filter((v, i, a) => a.indexOf(v) === i);

        for (const startLine of startCandidates) {
            if (startLine < 0 || startLine + snippetLines.length - 1 >= doc.lineCount) continue;
            const endLine = startLine + snippetLines.length - 1;
            const range = new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).range.end.character);
            const text = doc.getText(range).trim();
            if (text === snippetText) return range;
        }
        return null;
    }

    private getMissingImports(doc: vscode.TextDocument, desiredImports: string[]): string[] {
        const existingImports = this.extractPythonImports(doc)
            .split('\n')
            .map(l => l.trim())
            .filter(Boolean);
        return desiredImports
            .map(i => i.trim())
            .filter(i => i && !existingImports.includes(i));
    }

    private getImportInsertLine(doc: vscode.TextDocument): number {
        let line = 0;
        if (doc.lineCount === 0) return 0;

        const firstLine = doc.lineAt(0).text.trim();
        if (firstLine.startsWith('#!')) line = 1;

        if (line < doc.lineCount) {
            const maybeDoc = doc.lineAt(line).text.trim();
            if (maybeDoc.startsWith('"""') || maybeDoc.startsWith("'''")) {
                const quote = maybeDoc.startsWith('"""') ? '"""' : "'''";
                if (maybeDoc.endsWith(quote) && maybeDoc.length > 3) {
                    line += 1;
                } else {
                    for (let i = line + 1; i < doc.lineCount; i++) {
                        if (doc.lineAt(i).text.includes(quote)) {
                            line = i + 1;
                            break;
                        }
                    }
                }
            }
        }

        let lastImport = -1;
        for (let i = line; i < doc.lineCount; i++) {
            const text = doc.lineAt(i).text.trim();
            if (text.startsWith('import ') || text.startsWith('from ')) {
                lastImport = i;
            } else if (text && lastImport >= 0) {
                break;
            }
        }

        return lastImport >= 0 ? lastImport + 1 : line;
    }

    private buildImportBlock(doc: vscode.TextDocument, insertLine: number, importLines: string[]): string {
        const nextLineText = insertLine < doc.lineCount ? doc.lineAt(insertLine).text.trim() : '';
        const needsBlankLine = nextLineText.length > 0;
        const block = importLines.join('\n') + '\n';
        return needsBlankLine ? block + '\n' : block;
    }

    private async getDocument(filePath: string): Promise<vscode.TextDocument | undefined> {
         let absolutePath = filePath;
         if (!path.isAbsolute(filePath) && vscode.workspace.workspaceFolders) {
             absolutePath = path.join(vscode.workspace.workspaceFolders[0].uri.fsPath, filePath);
         }
         return await vscode.workspace.openTextDocument(absolutePath);
    }

    private async openFile(filePath: string, line: number) {
        const doc = await this.getDocument(filePath);
        if (doc) {
            const editor = await vscode.window.showTextDocument(doc);
            const range = doc.lineAt(line - 1).range;
            editor.selection = new vscode.Selection(range.start, range.end);
            editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
        }
    }
}
