// Smoke test: spawn the server over stdio, list tools, call each one
// against the live public API and print a one-line summary per tool.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: ["index.js"],
  env: { ...process.env },
});
const client = new Client({ name: "smoke-test", version: "0.1.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));

async function call(name, args) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  if (res.isError) throw new Error(`${name} failed: ${text}`);
  return JSON.parse(text);
}

const bot = await call("get_bot", { name: "xiaou-striker" });
console.log(
  `get_bot: ${bot.name} v=${bot.active_version.label} sets=${bot.active_version.ranked_sets} ` +
    `W-L-D=${bot.active_version.wins}-${bot.active_version.losses}-${bot.active_version.draws} rating=${bot.active_version.rating}`
);

const ladder = await call("get_ladder", { limit: 3 });
console.log(
  `get_ladder: size=${ladder.ladder_size} top=${ladder.top.map((e) => `${e.rank}.${e.bot}(${e.rating})`).join(" ")}`
);

const find = await call("get_ladder", { find: "house-starter" });
console.log(`get_ladder find house-starter: ${JSON.stringify(find.found?.rank ?? null)} rank, rating=${find.found?.rating ?? "n/a"}`);

const matches = await call("get_bot_matches", { name: "xiaou-striker", limit: 3 });
console.log(
  `get_bot_matches: ${matches.matches.map((m) => `${m.result} vs ${m.opponent}`).join("; ")}`
);

if (matches.matches[0]) {
  const match = await call("get_match", { id: matches.matches[0].id });
  console.log(`get_match: ${match.id} winner=${match.winner} games=${match.games.length}`);
}

const opps = await call("get_bot_opponents", { name: "xiaou-striker", limit: 3 });
console.log(
  `get_bot_opponents: ${opps.opponents.map((o) => `${o.bot} ${o.wins}-${o.losses}-${o.draws}`).join("; ")}`
);

const live = await call("get_live_matches", { limit: 3 });
console.log(`get_live_matches: live_count=${live.live_count}`);

const ladders = await call("list_ladders", {});
console.log(`list_ladders: ${ladders.ladders.map((l) => l.slug).join(", ")}`);

await client.close();
console.log("SMOKE OK");
