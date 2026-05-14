# 🛡️ SecLens

**SecLens** is your intelligent security pair programmer for VS Code. It combines static analysis (Bandit) with OpenAI's API to detect, explain, and fix security vulnerabilities in Python code with contextual intelligence.

## ✨ Key Features

*   **🔍 Automated Detection**: Instantly finds security flaws in your Python code using `bandit`.
*   **🧠 AI-Powered Analysis**: Uses OpenAI's advanced models to understand *why* code is dangerous in a given situation.
*   **💡 Smart Explanations**: Get detailed descriptions, CWE references, and CIA impact ratings with data flow analysis.
*   **🔍 Hover Information**: Instantly see security issue details, fixes, and risk assessments on code hover.
*   **📋 Sidebar Dashboard**: Browse all findings with sorting, filtering, and quick navigation.
*   **🛠️ Smart Fix with Context**: Context-aware AI-generated patches that understand your full flow for precise, working fixes.
*   **⚡ One-Click Application**: Apply suggested fixes directly to your code.

## 🚀 Prerequisites

Before using SecLens, ensure you have the following installed:

1.  **Node.js**: [Download & Install](https://nodejs.org/) (Version 18+ recommended)
2.  **Python**: [Download & Install](https://www.python.org/) (Version 3.8+ recommended)
3.  **OpenAI API Key**: [Get your API key](https://platform.openai.com/api-keys)

## 📦 Installation

1.  **Clone the repository:**
    ```bash
    git clone https://github.com/EduardoAreias1906/seclens.git
    cd seclens
    ```

2.  **Install NPM dependencies:**
    ```bash
    npm install
    ```

3.  **Create a .env file (do not commit):**
    ```env
    OPENAI_API_KEY=sk-...
    ```
    Use `.env.example` as a template. `.env` is already ignored by `.gitignore`.

4.  **Install Python dependencies:**
    ```bash
    pip install -r requirements.txt
    ```
    *(Note: This installs `bandit`, which is required for scanning.)*

## ⚙️ Configuration

SecLens supports environment variables and VS Code Settings. For security, prefer `.env` for secrets and use settings for non-secret preferences.

Environment variables loaded from `.env` at workspace root:

*   **`OPENAI_API_KEY`** *(Recommended)*: Your OpenAI API key.

VS Code Settings (`Cmd+,` → search "SecLens"):

*   **`seclens.apiKey`** *(Required)*: Your OpenAI API key. [Get your key here](https://platform.openai.com/api-keys).
*   **`seclens.apiBaseUrl`** (Optional): OpenAI API endpoint (default: `https://api.openai.com/v1/chat/completions`).
*   **`seclens.modelName`** (Optional): The LLM model to use (default: `gpt-4o-mini`). Examples: `gpt-4o`, `gpt-4`, `gpt-3.5-turbo` (cheaper capable fast models).
*   **`seclens.maxIssues`**: Max number of issues to analyze with AI (default: `50`).
*   **`seclens.concurrency`**: Number of simultaneous AI requests (default: `3`).

## ▶️ Running the Extension

1.  Open the project in **VS Code**.
2.  Press `F5` to launch a new Extension Development Host window.
3.  Open a Python project in the new window.
4.  Run the command: **`SecLens: Scan Project`** (Ctrl+Shift+P / Cmd+Shift+P).
5.  View results in the **SecLens** sidebar panel.

## 📖 Features in Detail

### 🔍 Hover Information
Hover over flagged code to instantly see:
- Severity level and vulnerability type
- CWE reference
- Detailed technical explanation
- Suggested fix preview
- CIA impact assessment (Confidentiality, Integrity, Availability)
- Quick link to apply the fix

### 📋 Sidebar Dashboard
The SecLens sidebar shows all security findings with:
- Filterable issue list with sorting by severity and line number
- Direct file navigation
- Issue descriptions and CIA impact visualization
- Smart Fix button for context-aware analysis
- Apply Fix button to implement suggestions

### 🛠️ Smart Fix with Context
SecLens analyzes the complete function context when you click "Smart Fix":
- Extracts the full function containing the vulnerability
- Sends the complete code context to OpenAI
- Receives context-aware, working code patches
- Provides explanations of how the data flow creates the vulnerability

## 📂 Project Structure

*   `src/extension.ts`: Main entry point. Registers commands and views.
*   `src/analyzer.ts`: Handles running `bandit` scans.
*   `src/llm.ts`: Connects to OpenAI API for enrichment with optional context.
*   `src/hoverProvider.ts`: Provides inline hover information for detected issues.
*   `src/sidebarProvider.ts`: Manages the sidebar webview with interactive features.
*   `src/panel.ts`: Generates the HTML UI for the sidebar dashboard.
*   `src/types.ts`: TypeScript interfaces for security issues.
