import * as vscode from 'vscode';
import { SecurityIssue } from './types';

export class SecLensHoverProvider implements vscode.HoverProvider {
    
    // We need access to the issues to find the right data
    constructor(private readonly issues: SecurityIssue[]) {}

    provideHover(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): vscode.ProviderResult<vscode.Hover> {
        // (Bandit is 1-based, VS Code is 0-based)
        const issue = this.issues.find(i => 
            document.fileName === i.file && 
            (i.line - 1) === position.line
        );

        if (!issue) return null;

        // 2. Build the Markdown Content
        const markdown = new vscode.MarkdownString();
        markdown.supportHtml = true; // Allow some HTML tags if needed
        markdown.isTrusted = true;   // Allow executing commands via links

        // HEADER: We use standard emojis because VS Code markdown supports them well
        const severityIcon = issue.severity === 'HIGH' ? '⚠️' : (issue.severity === 'MEDIUM' ? '⚡' : 'ℹ️');
        markdown.appendMarkdown(`### ${severityIcon} **${issue.severity}** | **${issue.cwe || 'Unknown CWE'}** ${issue.title}\n\n`);

        // --- DESCRIPTION ---
        markdown.appendMarkdown(`${issue.description || 'No detailed description available.'}\n\n`);

        // --- SEPARATOR ---
        markdown.appendMarkdown(`---\n\n`);

        // We format the fix as code using backticks
        if (issue.suggested_fix) {
            markdown.appendMarkdown(`**Fix:** \`${issue.suggested_fix.trim().split('\n')[0]}\`\n\n`);
        } else {
             markdown.appendMarkdown(`**Fix:** Analysis in progress...\n\n`);
        }

        // --- CIA IMPACT ---
        const cia = issue.cia_impact || { confidentiality: 'Low', integrity: 'Low', availability: 'Low' };
        
        const cColor = cia.confidentiality === 'High' ? '🟥' : (cia.confidentiality === 'Low' ? '🟩' : '🟧');
        const iColor = cia.integrity === 'High' ? '🟥' : (cia.integrity === 'Low' ? '🟩' : '🟧');
        const aColor = cia.availability === 'High' ? '🟥' : (cia.availability === 'Low' ? '🟩' : '🟧');

        markdown.appendMarkdown(`**Confidentiality** ${cColor} &nbsp; **Integrity** ${iColor} &nbsp; **Availability** ${aColor}\n\n`);

        // This creates a clickable link inside the hover that runs your fix command
        const index = this.issues.indexOf(issue);
        const commandUri = vscode.Uri.parse(`command:seclens.applyFixFromHover?${encodeURIComponent(JSON.stringify({ index }))}`);
        markdown.appendMarkdown(`[⚡ Apply Smart Fix](${commandUri})`);

        return new vscode.Hover(markdown);
    }
}