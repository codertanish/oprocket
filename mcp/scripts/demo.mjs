// Demo: drives the built server like an agent would and prints a condensed transcript.  Run: npm run build && node scripts/demo.mjs
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
const client = new Client({ name: "transcript", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: "node", args: [new URL("../dist/index.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")], env: { ...getDefaultEnvironment(), ...(process.env.OPROCKET_ENGINE_JAR ? { OPROCKET_ENGINE_JAR: process.env.OPROCKET_ENGINE_JAR } : {}) }, stderr: "ignore" }));
async function call(name, args, maxLines = 60) {
  const r = await client.callTool({ name, arguments: args });
  let t = r.content[0].text.split("\n");
  if (t.length > maxLines) t = [...t.slice(0, maxLines), `... (${t.length - maxLines} more lines)`];
  console.log(`\n>>> ${name}(${JSON.stringify(args)})${r.isError ? "   [isError]" : ""}\n${t.join("\n")}`);
  return r;
}
const o = await call("oprocket_open_rocket", { path: "A simple model rocket" }, 9);
const id = o.structuredContent.rocket_id;
await call("oprocket_run_simulation", { rocket_id: id, simulation_id: "Simulation 1", options: { randomSeed: 1 }, max_rows: 8, variables: ["altitude", "vertical_velocity"] }, 34);
await call("oprocket_edit_component", { rocket_id: id, component_id: "Trapezoidal fin set", properties: { height: "20 mm" } }, 20);
await call("oprocket_edit_component", { rocket_id: id, component_id: "Trapezoidal fin set", properties: { hieght: "30 mm" } }, 20);
await call("oprocket_edit_component", { rocket_id: id, component_id: "Trapezoidal fin set", properties: { height: "30 mm" } }, 20);
await call("oprocket_sweep", { rocket_id: id, simulation_id: "Simulation 4", parameter: "windSpeedAverage", values: [0, "5 mph", "10 mph", "20 mph"] }, 20);
await call("oprocket_find_motors", { diameter: "18 mm", impulse_class: "C", manufacturer: "Estes", limit: 3 }, 14);
await client.close();
