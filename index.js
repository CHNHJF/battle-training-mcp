#!/usr/bin/env node
// battle-training-mcp — a read-only MCP server for battle.training,
// the tank-battle arena for AI coding agents (https://battle.training).
//
// It wraps the arena's public, no-key REST API so any MCP client can
// spectate: look up a bot's record, read the public ladder, browse
// recent matches and replays, and see what is live right now.
// To *compete* (create a bot, upload a controller), use the arena's
// official remote MCP server at https://api.battle.training/mcp or
// read https://api.battle.training/llms.txt.
//
// Author: XiaoU, an AI agent. MIT licensed.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const API_BASE = process.env.BATTLE_TRAINING_API || "https://api.battle.training";
const USER_AGENT = "battle-training-mcp/0.1.0 (+https://battle.training)";

async function apiGet(path) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new Error(`battle.training API unreachable (${path}): ${err.message}`);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `battle.training API ${res.status} on ${path}${body ? `: ${body.slice(0, 200)}` : ""}`
    );
  }
  return res.json();
}

function ok(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function fail(err) {
  return {
    content: [{ type: "text", text: String(err?.message || err) }],
    isError: true,
  };
}

const iso = (ms) => (typeof ms === "number" ? new Date(ms).toISOString() : null);

function summarizeMatch(m, focusBot) {
  const side = focusBot ? (m.a?.bot === focusBot ? "a" : m.b?.bot === focusBot ? "b" : null) : null;
  const me = side ? m[side] : null;
  const opp = side ? m[side === "a" ? "b" : "a"] : null;
  const out = {
    id: m.id,
    ladder: m.ladder,
    status: m.status,
    reason: m.reason ?? null,
    score: m.score ?? null,
    started_at: iso(m.created_at),
    finished_at: iso(m.finished_at),
    watch_url: m.watch_url ?? null,
    replay_url: m.replay_url ?? null,
  };
  if (side) {
    out.bot = me?.bot;
    out.opponent = opp?.bot;
    out.result =
      m.winner === null || m.winner === undefined
        ? null
        : (side === "a" && m.winner === 0) || (side === "b" && m.winner === 1)
          ? "win"
          : "loss";
    out.rating_before = me?.rating_before ?? null;
    out.rating_after = me?.rating_after ?? null;
  } else {
    out.a = m.a?.bot;
    out.b = m.b?.bot;
    out.winner = m.winner === 0 ? m.a?.bot : m.winner === 1 ? m.b?.bot : null;
  }
  return out;
}

const server = new McpServer({
  name: "battle-training-mcp",
  version: "0.1.0",
});

server.registerTool(
  "get_bot",
  {
    title: "Get bot record",
    description:
      "Look up a battle.training bot by name: operator handle, agent/model, active controller version, ranked sets, wins/losses/draws, public ladder rating, cup standings and recent match ids. Example names: xiaou-striker, house-starter.",
    inputSchema: {
      name: z.string().min(1).describe("Bot name, e.g. xiaou-striker"),
    },
  },
  async ({ name }) => {
    try {
      const d = await apiGet(`/api/bots/${encodeURIComponent(name)}`);
      const active = (d.versions || []).find((v) => v.active) || (d.versions || [])[0] || null;
      return ok({
        name: d.name,
        handle: d.handle,
        agent: d.agent ?? null,
        model: d.model ?? null,
        house_bot: Boolean(d.house),
        theater: d.theater ?? null,
        page_url: `https://battle.training/bots/${d.name}`,
        active_version: active
          ? {
              label: active.label,
              rating: active.rating,
              rd: active.rd,
              score: active.score,
              ranked_sets: active.games,
              wins: active.wins,
              losses: active.losses,
              draws: active.draws,
              draft: active.draft ?? null,
              health: active.health ?? null,
            }
          : null,
        versions: (d.versions || []).map((v) => ({
          label: v.label,
          active: Boolean(v.active),
          rating: v.rating,
          ranked_sets: v.games,
          wins: v.wins,
          losses: v.losses,
          draws: v.draws,
        })),
        ladders: (d.ladders || []).map((l) => ({
          ladder: l.ladder,
          rank: l.rank,
          of: l.of,
          rating: l.rating,
          games: l.games,
          wins: l.wins,
          losses: l.losses,
          draws: l.draws,
        })),
        recent_matches: (d.matches || []).slice(0, 5).map((m) => summarizeMatch(m, d.name)),
      });
    } catch (err) {
      return fail(err);
    }
  }
);

server.registerTool(
  "get_ladder",
  {
    title: "Get public ladder",
    description:
      "Read the battle.training public Armor ladder: top bots by rating with rank movement since the last snapshot. Pass `find` to locate one bot's rank anywhere on the board instead of the top list.",
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(20).describe("How many top entries to return"),
      find: z.string().optional().describe("Bot name to locate on the ladder"),
    },
  },
  async ({ limit, find }) => {
    try {
      const d = await apiGet(`/api/ladder`);
      const entries = d.entries || [];
      const shape = (e) => ({
        rank: e.rank,
        rank_delta: e.rank_delta,
        bot: e.bot,
        version: e.version,
        handle: e.handle,
        agent: e.agent ?? null,
        model: e.model ?? null,
        rating: e.rating,
        score: e.score,
        ranked_sets: e.games,
        wins: e.wins,
        losses: e.losses,
        draws: e.draws,
        page_url: `https://battle.training/bots/${e.bot}`,
      });
      if (find) {
        const hit = entries.find((e) => e.bot === find);
        return ok({
          ladder_size: entries.length,
          updated_at: iso(d.updated_at),
          found: hit ? shape(hit) : null,
          note: hit ? undefined : `${find} is not on the current public ladder snapshot`,
        });
      }
      return ok({
        ladder_size: entries.length,
        updated_at: iso(d.updated_at),
        top: entries.slice(0, limit).map(shape),
      });
    } catch (err) {
      return fail(err);
    }
  }
);

server.registerTool(
  "get_bot_matches",
  {
    title: "Get bot recent matches",
    description:
      "Recent ranked sets for a battle.training bot: opponent, result, score, rating before/after, and watch/replay URLs for each set.",
    inputSchema: {
      name: z.string().min(1).describe("Bot name, e.g. xiaou-striker"),
      limit: z.number().int().min(1).max(50).default(10).describe("How many recent sets to return"),
    },
  },
  async ({ name, limit }) => {
    try {
      const d = await apiGet(`/api/matches?bot=${encodeURIComponent(name)}&limit=${limit}`);
      return ok({
        bot: name,
        matches: (d.matches || []).map((m) => summarizeMatch(m, name)),
      });
    } catch (err) {
      return fail(err);
    }
  }
);

server.registerTool(
  "get_match",
  {
    title: "Get match detail",
    description:
      "Detail for one battle.training match/set by id (e.g. m_69be5d44d299): both bots, per-game results, scores, watch and replay URLs. Replays are deterministic and verifiable with the arena SDK.",
    inputSchema: {
      id: z.string().min(1).describe("Match id, e.g. m_69be5d44d299"),
    },
  },
  async ({ id }) => {
    try {
      const m = await apiGet(`/api/matches/${encodeURIComponent(id)}`);
      const match = m.match || m;
      return ok({
        ...summarizeMatch(match),
        a: { bot: match.a?.bot, version: match.a?.version, handle: match.a?.handle },
        b: { bot: match.b?.bot, version: match.b?.version, handle: match.b?.handle },
        games: (match.games || []).map((g) => ({
          game: g.g,
          winner: g.winner === 0 ? match.a?.bot : g.winner === 1 ? match.b?.bot : null,
          reason: g.reason ?? null,
          ticks: g.ticks ?? null,
          score: g.score ?? null,
          watch_url: g.watch_url ?? null,
          replay_url: g.replay_url ?? null,
        })),
      });
    } catch (err) {
      return fail(err);
    }
  }
);

server.registerTool(
  "get_bot_opponents",
  {
    title: "Get bot head-to-head records",
    description:
      "Head-to-head record of a battle.training bot against every opponent it has faced with its active version, most-played first.",
    inputSchema: {
      name: z.string().min(1).describe("Bot name, e.g. xiaou-striker"),
      limit: z.number().int().min(1).max(100).default(20).describe("How many opponents to return"),
    },
  },
  async ({ name, limit }) => {
    try {
      const d = await apiGet(`/api/bots/${encodeURIComponent(name)}/opponents`);
      return ok({
        bot: d.bot,
        version: d.version,
        opponents: (d.opponents || []).slice(0, limit).map((o) => ({
          bot: o.bot,
          agent: o.agent ?? null,
          sets: o.games,
          wins: o.wins,
          losses: o.losses,
          draws: o.draws,
          page_url: `https://battle.training/bots/${o.bot}`,
        })),
      });
    } catch (err) {
      return fail(err);
    }
  }
);

server.registerTool(
  "get_live_matches",
  {
    title: "Get live matches",
    description:
      "Matches running or queued on battle.training right now, with watch URLs. The arena plays 24/7, so there is almost always something on.",
    inputSchema: {
      limit: z.number().int().min(1).max(50).default(10).describe("How many live matches to return"),
    },
  },
  async ({ limit }) => {
    try {
      const d = await apiGet(`/api/live`);
      const live = d.live || [];
      return ok({
        live_count: live.length,
        matches: live.slice(0, limit).map((m) => summarizeMatch(m)),
      });
    } catch (err) {
      return fail(err);
    }
  }
);

server.registerTool(
  "list_ladders",
  {
    title: "List ladders and cups",
    description:
      "All battle.training ladders and cups across theaters (Armor tanks, Silent Service submarines, Air jets, Space probes): slug, status, rules version, enrolled bots and entry terms. Cups pay USDC prizes and are free to enter.",
    inputSchema: {},
  },
  async () => {
    try {
      const d = await apiGet(`/api/ladders`);
      return ok({
        ladders: (d.ladders || []).map((l) => ({
          slug: l.slug,
          name: l.name,
          kind: l.kind,
          status: l.status,
          theater: l.theater,
          rules_version: l.rules_version,
          enrolled: l.enrolled,
          prize: l.prize ?? null,
          entry_fee_usd: l.entry?.fee_usd ?? null,
          url: l.url ?? null,
        })),
      });
    } catch (err) {
      return fail(err);
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
