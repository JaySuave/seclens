import { SecurityIssue } from './types';

// Simple interface re-definition for panel.ts to avoid circular imports if strict
interface SortConfig {
    field: 'severity' | 'line';
    direction: 'asc' | 'desc' | 'none';
}

export function getWebviewContent(issues: SecurityIssue[], sortState: SortConfig = { field: 'severity', direction: 'none' }) {
    
    function escapeHtml(s: any) {
        if (!s) return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // --- Helper to generate sort button label/icon ---
    function getSortIcon(field: string) {
        if (sortState.field !== field) return '<span class="sort-arrow opacity-30">↕</span>'; // Inactive
        if (sortState.direction === 'asc') return '<span class="sort-arrow">↑</span>';
        if (sortState.direction === 'desc') return '<span class="sort-arrow">↓</span>';
        return '<span class="sort-arrow opacity-30">↕</span>';
    }

    function getBtnClass(field: string) {
        return sortState.field === field && sortState.direction !== 'none' ? 'sort-btn active' : 'sort-btn';
    }

    const cards = issues.map((issue, i) => {
        const hasFix = issue.suggested_fix && issue.suggested_fix.length > 0;
        
        return `
        <div class="issue-card ${issue.severity}">
            <div class="header">
                <span class="badge ${issue.severity}">${issue.severity}</span>
                
                <span class="filename" onclick="vscode.postMessage({command: 'openFile', file: '${escapeHtml(issue.file)}', line: ${issue.line}})">
                    ${escapeHtml(issue.file.split(/[\\/]/).pop())}:${issue.line}
                </span>

                <button class="icon-btn" title="Export this file to JSON" 
                    onclick="vscode.postMessage({command: 'exportFile', file: '${escapeHtml(issue.file)}'})">
                    📥
                </button>
            </div>

            <div class="description">
                ${escapeHtml(issue.description || 'Waiting for analysis...')}
            </div>
            
            <div class="fix-section">
                ${hasFix ? `<pre>${escapeHtml(issue.suggested_fix)}</pre>` : ''}
                <div class="actions">
                    ${hasFix ? `<button class="btn primary" onclick="vscode.postMessage({command: 'applyFix', index: ${i}})">✅ Apply Fix</button>` : ''}
                    <button class="btn secondary" onclick="vscode.postMessage({command: 'smartFix', index: ${i}})">
                        ${hasFix ? '✨ Improve Fix' : '✨ Improve Fix'}
                    </button>
                </div>
            </div>
        </div>`;
    }).join('');

    return `<!DOCTYPE html>
    <html lang="en">
    <head>
        <style>
            body { font-family: var(--vscode-font-family); padding: 10px; color: var(--vscode-editor-foreground); }
            
            /* --- TOOLBAR STYLES --- */
            .toolbar {
                display: flex;
                gap: 10px;
                margin-bottom: 15px;
                padding-bottom: 10px;
                border-bottom: 1px solid var(--vscode-widget-border);
            }
            .sort-btn {
                background: var(--vscode-button-secondaryBackground);
                color: var(--vscode-button-secondaryForeground);
                border: 1px solid transparent;
                padding: 4px 10px;
                cursor: pointer;
                font-size: 11px;
                border-radius: 3px;
                display: flex;
                align-items: center;
                gap: 5px;
            }
            .sort-btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
            .sort-btn.active {
                background: var(--vscode-button-background);
                color: var(--vscode-button-foreground);
                border-color: var(--vscode-focusBorder);
            }
            .sort-arrow { font-weight: bold; font-size: 13px; }
            .opacity-30 { opacity: 0.4; }

            /* --- CARD STYLES --- */
            .issue-card { background: #1f1f1f; border: 1px solid #3a3a3a; margin-bottom: 15px; border-radius: 6px; overflow: hidden; }
            
            /* Updated Header Layout for Export Button */
            .header { 
                background: #262626; 
                padding: 8px 10px; 
                display: flex; 
                align-items: center; 
                gap: 10px; 
            }
            
            .badge { padding: 3px 6px; border-radius: 3px; font-size: 11px; font-weight: bold; color: #fff; }
            .badge.HIGH { background-color: #ff4d4d; } 
            .badge.MEDIUM { background-color: #ff9900; }
            .badge.LOW { background-color: #00cc66; }
            
            /* Filename takes available space, pushing export button to end */
            .filename { 
                cursor: pointer; 
                color: var(--vscode-textLink-foreground); 
                font-weight: 500; 
                font-size: 13px;
                flex-grow: 1; 
            }
            .filename:hover { text-decoration: underline; }

            /* NEW: Icon Button Style */
            .icon-btn {
                background: transparent;
                border: none;
                color: var(--vscode-icon-foreground);
                cursor: pointer;
                font-size: 16px;
                padding: 2px 6px;
                border-radius: 3px;
                opacity: 0.7;
            }
            .icon-btn:hover {
                background: rgba(255, 255, 255, 0.1);
                opacity: 1;
            }

            .description { padding: 12px; font-size: 13px; opacity: 0.9; line-height: 1.4; }
            .fix-section { padding: 10px; border-top: 1px solid #3a3a3a; background: #212121; }
            pre { background: #2a2a2a; padding: 10px; border-radius: 4px; overflow-x: auto; margin: 0 0 10px 0; font-family: var(--vscode-editor-font-family); font-size: 12px; }
            .actions { display: flex; gap: 8px; }
            .btn { border: none; padding: 6px 12px; cursor: pointer; border-radius: 3px; font-size: 12px; display: flex; align-items: center; gap: 5px; }
            .btn:hover { opacity: 0.8; }
            .secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
            .primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
        </style>
    </head>
    <body>
        
        <div class="toolbar">
            <span style="font-size:12px; align-self:center; opacity:0.7; margin-right:5px;">Sort by:</span>
            
            <button class="${getBtnClass('severity')}" id="btn-severity">
                Severity ${getSortIcon('severity')}
            </button>
            
            <button class="${getBtnClass('line')}" id="btn-line">
                Line ${getSortIcon('line')}
            </button>
        </div>

        <h3 style="margin-top:0; margin-bottom: 15px;">Found ${issues.length} Issues</h3>
        ${cards}

        <script>
            const vscode = acquireVsCodeApi();
            
            let currentField = '${sortState.field}';
            let currentDir = '${sortState.direction}';

            function cycleSort(field) {
                if (field !== currentField) {
                    currentField = field;
                    currentDir = 'asc';
                } else {
                    if (currentDir === 'none') currentDir = 'asc';
                    else if (currentDir === 'asc') currentDir = 'desc';
                    else currentDir = 'none';
                }

                vscode.postMessage({
                    command: 'setSort',
                    field: currentField,
                    direction: currentDir
                });
            }

            document.getElementById('btn-severity').addEventListener('click', () => cycleSort('severity'));
            document.getElementById('btn-line').addEventListener('click', () => cycleSort('line'));
        </script>
    </body>
    </html>`;
}
