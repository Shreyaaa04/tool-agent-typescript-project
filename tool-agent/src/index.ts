import { mkdirSync, writeFileSync } from "node:fs";
import { runAgent } from "./agent.js";

const question =
  process.argv.slice(2).join(" ") ||
  "Using data/orders.csv, find all of Priya's orders and add up the amounts with the calculator. " +
    "Then check whether https://api.open-meteo.com/v1/forecast?latitude=17.4&longitude=78.5&current_weather=true returns status 200.";

console.log(`Question: ${question}\n`);
const result = await runAgent(question);

console.log(`\n=== ANSWER (${result.status}) ===\n${result.answer}`);

mkdirSync("runs", { recursive: true });
const file = `runs/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify({ question, ...result }, null, 2));
console.log(`\nTrace saved to ${file}`);
