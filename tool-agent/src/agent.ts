import { GoogleGenAI, type Content, type Part } from "@google/genai";
import { toolDefs, handlers } from "./tools.js";

const MODEL = process.env.MODEL ?? "gemini-3.8-flash";
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6);
const MAX_REPEATS = 2; // same tool + same input allowed this many times, then blocked

export type AgentModelApi = Pick<GoogleGenAI["models"], "generateContent">;

export type TraceEntry = {
  step: number;
  tool: string;
  input: unknown;
  output?: string;
  error?: string;
  ms: number;
};

export type AgentResult = {
  status: "done" | "step_limit";
  answer: string;
  trace: TraceEntry[];
};

const SYSTEM = `You are a careful assistant. Use the tools for math, data lookups, and live web data instead of guessing.
When you have enough information, answer the user directly without calling more tools.
The orders file is orders.csv with columns: customer, item, amount.`;

export async function runAgent(
  question: string,
  modelApi: AgentModelApi = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }).models
): Promise<AgentResult> {
  const contents: Content[] = [{ role: "user", parts: [{ text: question }] }];
  const trace: TraceEntry[] = [];
  const callCounts = new Map<string, number>();

  for (let step = 1; step <= MAX_STEPS; step++) {
    const response = await modelApi.generateContent({
      model: MODEL,
      contents,
      config: {
        systemInstruction: SYSTEM,
        tools: [{ functionDeclarations: toolDefs }],
      },
    });

    // Keep the model's full turn (including any thought signatures) so the next request has context.
    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) contents.push(modelContent);

    // No function calls means the model is finished.
    const calls = response.functionCalls ?? [];
    if (calls.length === 0) {
      return { status: "done", answer: response.text ?? "", trace };
    }

    const responseParts: Part[] = [];
    for (const call of calls) {
      const name = call.name ?? "unknown";
      const args = call.args ?? {};

      // Loop guard: detect the same call being repeated.
      const key = `${name}:${JSON.stringify(args)}`;
      const count = (callCounts.get(key) ?? 0) + 1;
      callCounts.set(key, count);

      const start = Date.now();
      let output: string;
      let isError = false;

      if (count > MAX_REPEATS) {
        output = "Blocked by loop guard: this exact call was already made. Use the results you already have.";
        isError = true;
      } else {
        try {
          const handler = handlers[name];
          if (!handler) throw new Error(`unknown tool: ${name}`);
          output = await handler(args);
        } catch (e) {
          output = (e as Error).message;
          isError = true;
        }
      }

      const ms = Date.now() - start;
      trace.push({
        step,
        tool: name,
        input: args,
        ...(isError ? { error: output } : { output }),
        ms,
      });
      console.log(
        `[step ${step}] ${name} ${JSON.stringify(args)} -> ${isError ? "ERROR: " : ""}${output.slice(0, 120)} (${ms}ms)`
      );

      responseParts.push({
        functionResponse: {
          ...(call.id ? { id: call.id } : {}),
          name,
          response: isError ? { error: output } : { output },
        },
      });
    }

    contents.push({ role: "user", parts: responseParts });
  }

  // Step cap reached: stop instead of looping forever.
  return {
    status: "step_limit",
    answer: `Stopped after ${MAX_STEPS} steps without a final answer.`,
    trace,
  };
}
