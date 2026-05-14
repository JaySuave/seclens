import * as vscode from 'vscode';
import axios from 'axios';
import { SecurityIssue } from './types';

export async function enrichIssueWithLLM(
    issue: SecurityIssue,
    contextCode?: string,
    options?: { smartFix?: boolean }
): Promise<SecurityIssue> {
    const config = vscode.workspace.getConfiguration('seclens');
    // Prefer environment variable, fallback to VS Code setting
    const API_KEY = process.env.OPENAI_API_KEY || '';
    const API_URL = config.get<string>('apiBaseUrl') || 'https://api.openai.com/v1/chat/completions';
    const MODEL_NAME = config.get<string>('modelName') || 'gpt-4o-mini';

    if (!API_KEY) {
        issue.description = "Configuration Error: Missing OPENAI_API_KEY in environment (.env).";
        return issue;
    }

    // 1. Determine if we are doing a "Smart Fix" (Context Provided) or a "Quick Scan"
    const isSmartScan = !!contextCode || !!options?.smartFix;
    const codeToAnalyze = contextCode || issue.code_snippet;
    console.log(`[SecLens][LLM] enrichIssueWithLLM called. SmartScan=${isSmartScan}`);
    console.log('[SecLens][LLM] Context sent to model:\n' + codeToAnalyze);
    
    // 2. prompt Engineering
    const systemPrompt = "You are a senior Application Security Engineer. Output strictly valid JSON.";
    
    const userPrompt = `Analyze this code for security vulnerabilities.
    
    SMARTFIX: ${isSmartScan ? 'true' : 'false'}
    
    VULNERABILITY: ${issue.title}
    FILE: ${issue.file} (Line ${issue.line})
    
    CODE CONTEXT:
    ${codeToAnalyze}

    ${isSmartScan ? 'INSTRUCTION: The user has provided the full function/context. Explain specifically how the data flow in this function is dangerous. Return fix lines that replace ONLY the vulnerable lines (do not include imports inside the fix).' : ''}

    Return a JSON object with this exact structure (no markdown formatting):
    {
        "description": "Detailed technical explanation of why this is a risk IN THIS SPECIFIC CONTEXT.",
        "cwe": "CWE-ID",
        "cia": { "confidentiality": "High/Low", "integrity": "High/Low", "availability": "High/Low" },
        "fix": "The corrected Python code. Return ONLY the code block that replaces the specific lines. Do NOT repeat the original code or include imports.",
        "imports": ["Any required import lines, each as a full import statement."]
    }`;

    try {
        console.log(`[SecLens][LLM] Requesting ${MODEL_NAME} (SmartScan: ${isSmartScan})...`);

        const response = await axios.post(
            API_URL,
            {
                model: MODEL_NAME,
                messages: [
                    { role: "system", content: systemPrompt },
                    { role: "user", content: userPrompt }
                ],
                temperature: 0.1 // Lower temp for more deterministic code
            },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${API_KEY}`
                },
                timeout: 15000 // **Reduced to 15s** to fail faster if stuck
            }
        );

        console.log(`[SecLens][LLM] Response received. Processing...`);

        // 3. Robust JSON Parsing
        let content = response.data.choices[0].message.content;
        console.log('[SecLens][LLM] Raw response content:', content);
        
        // Remove Markdown code blocks if the LLM added them
        content = content.replace(/```json/g, '').replace(/```/g, '').trim();
        
        try {
            const enriched = JSON.parse(content);

            // Update the issue with new data
            issue.description = enriched.description || issue.description;
            issue.cwe = enriched.cwe || issue.cwe;
            issue.cia_impact = enriched.cia || issue.cia_impact;
            issue.suggested_fix = enriched.fix || enriched.suggested_fix;
            if (Array.isArray(enriched.imports)) {
                issue.suggested_imports = enriched.imports.filter((i: string) => typeof i === 'string');
            }
            console.log('[SecLens][LLM] Parsed fix:', issue.suggested_fix);
            
            console.log(`[SecLens][LLM] Parsed successfully.`);

        } catch (jsonErr) {
            console.error('[SecLens][LLM] JSON Parse Error:', jsonErr);
            console.log('Raw output was:', content);
            issue.description = "Error: AI response was not valid JSON. See Output panel.";
        }

    } catch (err: any) {
        const msg = axios.isAxiosError(err) 
            ? `API Error: ${err.message}` 
            : (err as Error).message;
        
        console.error(`[SecLens][LLM] Request Failed: ${msg}`);
        issue.description = `Analysis Failed: ${msg}`;
    }

    return issue;
}
