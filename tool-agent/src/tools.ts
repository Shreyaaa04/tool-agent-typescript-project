import { existsSync, readFileSync } from "node:fs";
import { resolve, relative, isAbsolute, sep } from "node:path";
import { Type, type FunctionDeclaration } from "@google/genai";

const DATA_DIR = resolve("data");
const HTTP_ALLOWLIST = ["api.open-meteo.com", "jsonplaceholder.typicode.com"];

// ---------- Calculator: small recursive-descent parser, no eval() ----------
export function evaluate(expr: string): number {
  const compact = expr.replace(/\s+/g, "");
  const tokens = compact.match(/\d+(\.\d+)?|[()+\-*/%]/g) ?? [];
  if (tokens.join("") !== compact) throw new Error("expression contains invalid characters");

  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];

  function parseExpr(): number {
    let v = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = next();
      const r = parseTerm();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  function parseTerm(): number {
    let v = parseFactor();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = next();
      const r = parseFactor();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  }
  function parseFactor(): number {
    const t = next();
    if (t === "-") return -parseFactor();
    if (t === "(") {
      const v = parseExpr();
      if (next() !== ")") throw new Error("missing closing parenthesis");
      return v;
    }
    if (t !== undefined && /^\d/.test(t)) return Number(t);
    throw new Error(`unexpected token: ${t ?? "end of input"}`);
  }

  const result = parseExpr();
  if (i !== tokens.length) throw new Error("unexpected trailing input");
  if (!Number.isFinite(result)) throw new Error("result is not a finite number");
  return result;
}

// ---------- CSV lookup: read-only, limited to data/ ----------
function lookupCsv(input: { file: string; column: string; value: string }): string {
  const path = resolve(DATA_DIR, input.file);
  // Compare relative paths instead of string prefixes, which break on Windows backslashes.
  const rel = relative(DATA_DIR, path);
  if (rel === "" || isAbsolute(rel) || rel.split(sep)[0] === "..") {
    throw new Error(`file must be inside data/ (got "${input.file}"; use just the file name, e.g. "orders.csv")`);
  }
  if (!existsSync(path)) throw new Error(`no such file: ${input.file}`);

  const [header, ...rows] = readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split(",").map((c) => c.trim()));
  const idx = header.indexOf(input.column);
  if (idx === -1) throw new Error(`column "${input.column}" not found. Columns: ${header.join(", ")}`);

  const matches = rows.filter((r) => r[idx]?.toLowerCase() === input.value.toLowerCase());
  return JSON.stringify({ header, count: matches.length, rows: matches.slice(0, 20) });
}

// ---------- HTTP GET: https only, allowlisted hosts, timeout, truncated body ----------
async function httpGet(input: { url: string }): Promise<string> {
  const url = new URL(input.url);
  if (url.protocol !== "https:") throw new Error("only https URLs are allowed");
  if (!HTTP_ALLOWLIST.includes(url.hostname)) throw new Error(`host not allowed: ${url.hostname}`);
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  const body = (await res.text()).slice(0, 2000);
  return `status ${res.status}\n${body}`;
}

// ---------- Function declarations the Gemini model sees ----------
export const toolDefs: FunctionDeclaration[] = [
  {
    name: "calculator",
    description: "Evaluate an arithmetic expression using + - * / % and parentheses. Use this for any math instead of computing in your head.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: { type: Type.STRING, description: "e.g. (1200 + 8500) * 2" },
      },
      required: ["expression"],
    },
  },
  {
    name: "csv_lookup",
    description: "Find rows in a CSV file inside data/ where a column equals a value. Returns the header, the total match count, and up to 20 matching rows.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        file: { type: Type.STRING, description: "File name inside data/, e.g. orders.csv" },
        column: { type: Type.STRING },
        value: { type: Type.STRING },
      },
      required: ["file", "column", "value"],
    },
  },
  {
    name: "http_get",
    description: "Send a GET request to an https URL on an allowed host. Returns the status code and the first 2000 characters of the body.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: { type: Type.STRING },
      },
      required: ["url"],
    },
  },
];

// ---------- Handlers that actually run the tools ----------
export const handlers: Record<string, (input: any) => Promise<string> | string> = {
  calculator: ({ expression }) => String(evaluate(expression)),
  csv_lookup: lookupCsv,
  http_get: httpGet,
};
