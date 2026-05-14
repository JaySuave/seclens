import { spawn } from 'child_process';
import { SecurityIssue } from './types';

export async function runBanditScan(workspacePath: string): Promise<SecurityIssue[]> {
    console.log('[SecLens][analyzer] runBanditScan:start', { workspacePath });
    return new Promise((resolve, reject) => {
        const args = ['-r', workspacePath, '-f', 'json'];
        console.log('[SecLens][analyzer] spawning bandit', { args });
        const child = spawn('bandit', args, { stdio: ['ignore', 'pipe', 'pipe'] });

        let stdout = '';
        let stderr = '';

        child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

        child.on('error', (err) => {
            console.error('[SecLens][analyzer] bandit:error', err);
            reject(new Error('Failed to start Bandit. Is Bandit installed and on PATH?'));
        });

        child.on('close', (code) => {
            console.log('[SecLens][analyzer] bandit:close', { code, stdoutLen: stdout.length, stderrLen: stderr.length });
            if (!stdout) {
                return reject(new Error(stderr || `Bandit exited with code ${code}`));
            }
            try {
                const results = JSON.parse(stdout);
                const issues: SecurityIssue[] = (results.results || []).map((r: any) => ({
                    file: r.filename,
                    line: r.line_number,
                    code_snippet: r.code,
                    raw_tool_id: r.test_id,
                    severity: (r.issue_severity || 'LOW').toUpperCase(),
                    title: r.issue_text,
                    description: undefined,
                    cwe: undefined
                }));
                console.log('[SecLens][analyzer] parsed issues', { count: issues.length });
                resolve(issues);
            } catch (e) {
                console.error('[SecLens][analyzer] parse:error', e);
                reject(new Error('Failed to parse Bandit JSON output.'));
            }
        });
    });
}