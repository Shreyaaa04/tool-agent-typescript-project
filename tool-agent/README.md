# Week 2: Tool-calling agent (TypeScript, Gemini)

## Setup
    npm install
    export GEMINI_API_KEY=your_key_here
    npm start

    ``` powershell
    $env:GEMINI_API_KEY = "your-key-here"
    ```

Optional: pass your own question, e.g. `npm start -- "What is (1200+8500)*2?"`
Env vars: `MODEL` (default gemini-3.8-flash), `MAX_STEPS` (default 6).

## What it does
- Tools: calculator (parser, no eval), csv_lookup (reads data/ only), http_get (https + host allowlist + 5s timeout).
- Step cap: the loop stops after MAX_STEPS.
- Loop guard: an identical tool call is blocked after 2 repeats.
- Logging: every tool call prints to the console and is saved to runs/*.json.

## Tests
    npm test
