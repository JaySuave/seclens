export interface SecurityIssue {
    // Data from Static Analyzer (Bandit)
    file: string;
    line: number;
    code_snippet: string;
    raw_tool_id: string; // e.g., B101
    severity: 'LOW' | 'MEDIUM' | 'HIGH';
    
    // Data enriched by LLM
    title?: string;
    description?: string; // Human-friendly explanation
    cwe?: string;         // Common Weakness Enumeration
    cia_impact?: {
        confidentiality: 'Low' | 'High';
        integrity: 'Low' | 'High';
        availability: 'Low' | 'High';
    };
    suggested_fix?: string;
    suggested_imports?: string[];
}
