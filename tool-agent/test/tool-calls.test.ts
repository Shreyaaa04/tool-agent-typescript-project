import assert from "node:assert/strict";
import test from "node:test";
import { runAgent, type AgentModelApi } from "../src/agent.js";
import { handlers, evaluate } from "../src/tools.js";

type ModelResponse = Awaited<ReturnType<AgentModelApi["generateContent"]>>;

function modelResponse(response: object): ModelResponse {
  return response as ModelResponse;
}

function mockModelApi(responses: ModelResponse[]) {
  const requests: Parameters<AgentModelApi["generateContent"]>[0][] = [];
  const modelApi: AgentModelApi = {
    generateContent: async (request) => {
      requests.push(request);
      const response = responses.shift();
      assert.ok(response, "unexpected model request");
      return response;
    },
  };
  return { modelApi, requests };
}

test("calculator evaluates precedence, parentheses, and unary negatives", () => {
  assert.equal(evaluate("(1200 + 8500) * 2"), 19400);
  assert.equal(handlers.calculator({ expression: "-5 + 2 * 3" }), "1");
});

test("calculator rejects invalid expressions and non-finite results", () => {
  assert.throws(() => evaluate("1 + process.exit()"), /invalid characters/);
  assert.throws(() => evaluate("1 / 0"), /finite number/);
});

test("csv_lookup matches values case-insensitively and returns the header and count", async () => {
  const result = JSON.parse(
    await handlers.csv_lookup({ file: "orders.csv", column: "customer", value: "pRiYa" })
  );
  assert.deepEqual(result, {
    header: ["customer", "item", "amount"],
    count: 3,
    rows: [
      ["Priya", "Keyboard", "1200"],
      ["Priya", "Monitor", "8500"],
      ["Priya", "Cable", "300"],
    ],
  });
});

test("csv_lookup rejects paths outside data/", () => {
  assert.throws(
    () => handlers.csv_lookup({ file: "..\\src\\agent.ts", column: "name", value: "x" }),
    /file must be inside data/
  );
});

test("http_get enforces https and the host allowlist before fetching", async () => {
  await assert.rejects(
    async () => handlers.http_get({ url: "http://api.open-meteo.com/" }),
    /only https/
  );
  await assert.rejects(
    async () => handlers.http_get({ url: "https://example.com/" }),
    /host not allowed/
  );
});

test("http_get returns status and truncates the response body", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("x".repeat(2100), { status: 201 });
  try {
    const output = await handlers.http_get({
      url: "https://api.open-meteo.com/v1/forecast",
    });
    assert.equal(output, `status 201\n${"x".repeat(2000)}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("runAgent executes tool calls and sends their outputs back to the model", async () => {
  const { modelApi, requests } = mockModelApi([
    modelResponse({
      functionCalls: [{ id: "call-1", name: "calculator", args: { expression: "6 * 7" } }],
    }),
    modelResponse({ text: "The answer is 42." }),
  ]);

  const result = await runAgent("What is 6 times 7?", modelApi);

  assert.equal(result.status, "done");
  assert.equal(result.answer, "The answer is 42.");
  assert.equal(result.trace.length, 1);
  assert.equal(result.trace[0].output, "42");
  const contents = requests[1].contents;
  const lastContent = Array.isArray(contents) ? contents[contents.length - 1] : contents;
  assert.ok(typeof lastContent === "object" && lastContent !== null && "parts" in lastContent);
  assert.deepEqual(lastContent.parts?.[0], {
    functionResponse: {
      id: "call-1",
      name: "calculator",
      response: { output: "42" },
    },
  });
});

test("runAgent blocks a repeated tool call after the allowed retries", async () => {
  const repeatedCall = modelResponse({
    functionCalls: [{ name: "calculator", args: { expression: "2 + 2" } }],
  });
  const { modelApi } = mockModelApi([
    repeatedCall,
    repeatedCall,
    repeatedCall,
    modelResponse({ text: "Done." }),
  ]);

  const result = await runAgent("Calculate 2 + 2.", modelApi);

  assert.equal(result.trace.length, 3);
  assert.deepEqual(result.trace.slice(0, 2).map((entry) => entry.output), ["4", "4"]);
  assert.match(result.trace[2].error ?? "", /Blocked by loop guard/);
});
