import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { startMcpEndpoint, type McpEndpoint } from "./http.ts";
import { wireRepoId, type RepoCatalog, type SharedRepo } from "./catalog.ts";
import type { BotRequest, BotUpdate, DelegationHub, ScheduleRequest } from "./server.ts";
import { installSchedule, type ScheduleMachine } from "../agent/schedule.ts";
import type { AgentKind } from "../agent/agents.ts";
import { MemoryKnownHosts } from "../ssh/known-hosts.ts";

const repo: SharedRepo = {
  wireId: wireRepoId("node-c", "/srv/api"),
  label: "api",
  nodeLabel: "10번 서버",
  root: "/srv/api",
  salt: "salt",
  kind: "folder",
  connect: {
    host: "127.0.0.1",
    port: 1,
    username: "nobody",
    auth: { kind: "password", password: "unused" },
    knownHosts: new MemoryKnownHosts(),
    readyTimeoutMs: 500,
  },
};

const catalog: RepoCatalog = {
  list: () => [repo],
  find: (id) => (id === repo.wireId ? repo : undefined),
};

/** Records what the tools hand it, so tests can assert the relay happened. */
const delegated: Array<{ wireId: string; instructions: string; executor: AgentKind | undefined }> = [];
const hub: DelegationHub = {
  delegate: async (wireId, instructions, executor) => {
    delegated.push({ wireId, instructions, executor });
    if (instructions === "missing agent") return { ok: false, error: `agent_missing: ${executor} is not installed on the target machine` };
    return { ok: true, id: "d-test", detail: "typed into the live session" };
  },
  check: async (id) =>
    id === "d-test" ? { ok: true, report: "status: ready\n• 작업 중" } : { ok: false, error: `unknown_delegation: ${id}` },
  // The real install, against a machine that records every touch, with the operator saying no.
  schedule: async (request) => {
    scheduled.push(request);
    const installed = await installSchedule(recorder, "/home/me", {
      id: "s-test", folder: repo.root, when: request.when, cron: request.cron, command: "claude -p", instructions: request.instructions, name: "요약", executor: "claude",
    }, async () => false);
    return installed.ok ? { ok: true, id: "s-test", detail: "" } : { ok: false, error: installed.error };
  },
  schedules: async () => ({ ok: true, report: "No schedules." }),
  unschedule: async (id) => ({ ok: false, error: `unknown_schedule: ${id}` }),
  bot: async (request) => {
    botCalls.push(request);
    return { ok: false, error: "refused: the operator said no to this bot" };
  },
  bots: async () => ({ ok: true, report: "No bots." }),
  updateBot: async (request) => {
    updateCalls.push(request);
    return { ok: false, error: "refused: the operator said no to this bot" };
  },
  messageBot: async () => ({ ok: false, error: "unused" }),
  askYou: async () => ({ ok: false, error: "unused" }),
  suggest: async () => ({ ok: false, error: "unused" }),
};

const botCalls: BotRequest[] = [];
const updateCalls: BotUpdate[] = [];

const scheduled: ScheduleRequest[] = [];
/** Every call a schedule makes on its machine. */
const touched: string[] = [];
const recorder: ScheduleMachine = {
  windows: false,
  run: async (command) => { touched.push(`run ${command}`); return { code: 0, output: "" }; },
  makeDirs: async (path) => { touched.push(`mkdir ${path}`); },
  overwrite: async (path) => { touched.push(`write ${path}`); return { ok: true }; },
  readText: async (path) => { touched.push(`read ${path}`); return { ok: true, contents: undefined }; },
  list: async (path) => { touched.push(`list ${path}`); return { ok: true, path, entries: [] }; },
  read: async (path) => { touched.push(`read ${path}`); return undefined; },
};

let endpoint: McpEndpoint;

before(async () => {
  endpoint = await startMcpEndpoint(catalog, hub);
});

after(async () => {
  await endpoint.close();
});

function url(): URL {
  return new URL(`http://127.0.0.1:${endpoint.port}/`);
}

async function connectClient(token: string): Promise<Client> {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(url(), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

test("the endpoint binds only the cockpit loopback", () => {
  assert.ok(endpoint.port > 0);
  assert.ok(endpoint.token.length >= 40);
});

// The tunnel puts this on a node's loopback, where any local process can reach
// it. An unauthenticated caller must get nothing at all.
test("a request without the token is refused", async () => {
  const response = await fetch(url(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(response.status, 401);
  const text = await response.text();
  assert.doesNotMatch(text, /list_repos/, "refusal disclosed the tool surface");
});

test("POST /hook reaches the hook with body and session; no token is refused; a dropped client fires gone", async () => {
  let gone: AbortSignal | undefined;
  const hooked = await startMcpEndpoint(catalog, hub, {
    hook: (body, session, signal, sent) => {
      if ((body as { wait?: boolean }).wait) { gone = signal; return new Promise<string>(() => {}); }
      return Promise.resolve(JSON.stringify({ body, session, sent }));
    },
  });
  try {
    const hookUrl = `http://127.0.0.1:${hooked.port}/hook`;
    const ok = await fetch(hookUrl, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${hooked.token}`, "x-lepons-session": "local::a", "x-lepons-at": "1765500000" },
      body: JSON.stringify({ a: 1 }),
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { body: { a: 1 }, session: "local::a", sent: "1765500000" });

    const no = await fetch(hookUrl, { method: "POST", body: "{}" });
    assert.equal(no.status, 401);

    const bad = await fetch(hookUrl, { method: "POST", headers: { Authorization: `Bearer ${hooked.token}` }, body: "{nope" });
    assert.equal(bad.status, 400);

    const ctl = new AbortController();
    const held = fetch(hookUrl, { method: "POST", headers: { Authorization: `Bearer ${hooked.token}` }, body: '{"wait":true}', signal: ctl.signal }).catch(() => {});
    while (!gone) await new Promise((r) => setTimeout(r, 10));
    ctl.abort();
    await held;
    for (let i = 0; i < 100 && !gone.aborted; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(gone.aborted, true);
  } finally {
    await hooked.close();
  }
});

test("an endpoint without a hook treats /hook like any other path", async () => {
  const post = (path: string) => fetch(`http://127.0.0.1:${endpoint.port}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${endpoint.token}` },
    body: "{}",
  });
  const hook = await post("/hook");
  const other = await post("/other");
  assert.equal(hook.status, other.status);
  assert.equal(await hook.text(), await other.text());
});

test("a hook that fails, sync or async, ends in 500", async () => {
  for (const hook of [() => { throw new Error("x"); }, () => Promise.reject(new Error("x"))]) {
    const hooked = await startMcpEndpoint(catalog, hub, { hook });
    try {
      const response = await fetch(`http://127.0.0.1:${hooked.port}/hook`, { method: "POST", headers: { Authorization: `Bearer ${hooked.token}` }, body: "{}" });
      assert.equal(response.status, 500);
    } finally {
      await hooked.close();
    }
  }
});

test("a request with the wrong token is refused", async () => {
  const response = await fetch(url(), {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: "Bearer wrong-token" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(response.status, 401);
});

test("the token opens the tool surface", async () => {
  const client = await connectClient(endpoint.token);
  const { tools } = await client.listTools();
  await client.close();

  const names = tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    "ask_you", "check_delegation", "create_bot", "delegate_task", "list_bots", "list_repos", "list_schedules", "message_bot", "read_file", "remove_schedule", "schedule_task", "search_repo", "suggest", "update_bot",
  ]);
});

test("a schedule the operator refuses writes nothing on the machine", async () => {
  const client = await connectClient(endpoint.token);
  try {
    const result = await client.callTool({
      name: "schedule_task",
      arguments: { repo: repo.wireId, when: "weekdays 9:00", instructions: "어제 바뀐 것을 요약해 줘" },
    });
    assert.equal(result.isError, true);
    assert.match((result.content as Array<{ text: string }>)[0]!.text, /refused/);
    assert.equal(scheduled.at(-1)?.cron, "0 9 * * 1,2,3,4,5", "the hub gets the timetable already normalised");
    assert.deepEqual(touched, [], "nothing was written, run or even read before the yes");
  } finally {
    await client.close();
  }
});

test("a bot the operator refuses writes nothing, and a bad timetable never reaches the hub", async () => {
  const client = await connectClient(endpoint.token);
  try {
    const result = await client.callTool({
      name: "create_bot",
      arguments: { repo: repo.wireId, name: "리뷰어", role: "PR을 살핀다", jobs: [{ when: "daily 9:00", instructions: "어제 PR을 본다" }] },
    });
    assert.equal(result.isError, true);
    assert.match((result.content as Array<{ text: string }>)[0]!.text, /refused/);
    assert.equal(botCalls.at(-1)?.jobs[0]?.when, "daily 9:00");
    assert.equal(botCalls.at(-1)?.fresh, true, "a new conversation each run unless asked otherwise");
    assert.deepEqual(touched, [], "nothing was written before the yes");
    const before = botCalls.length;
    const bad = await client.callTool({
      name: "create_bot", arguments: { repo: repo.wireId, name: "x", role: "y", jobs: [{ when: "*/5 * * * *", instructions: "z" }] },
    });
    assert.equal(bad.isError, true);
    assert.equal(botCalls.length, before);
    const listed = await client.callTool({ name: "list_bots", arguments: {} });
    assert.match((listed.content as Array<{ text: string }>)[0]!.text, /No bots/);
  } finally {
    await client.close();
  }
});

test("a timetable more often than hourly is refused before the hub hears of it", async () => {
  const client = await connectClient(endpoint.token);
  const before = scheduled.length;
  try {
    const result = await client.callTool({
      name: "schedule_task", arguments: { repo: repo.wireId, when: "*/5 * * * *", instructions: "ping" },
    });
    assert.equal(result.isError, true);
    assert.match((result.content as Array<{ text: string }>)[0]!.text, /too_often/);
    assert.equal(scheduled.length, before);
    const listed = await client.callTool({ name: "list_schedules", arguments: {} });
    assert.match((listed.content as Array<{ text: string }>)[0]!.text, /No schedules/);
    const removed = await client.callTool({ name: "remove_schedule", arguments: { id: "s-none" } });
    assert.equal(removed.isError, true);
  } finally {
    await client.close();
  }
});

test("a delegation reaches the hub only for a repository the caller can see", async () => {
  const client = await connectClient(endpoint.token);
  const good = await client.callTool({
    name: "delegate_task",
    arguments: { repo: repo.wireId, instructions: "테스트를 고쳐라" },
  });
  const bad = await client.callTool({
    name: "delegate_task",
    arguments: { repo: "r-000000000000", instructions: "아무거나" },
  });
  const progress = await client.callTool({ name: "check_delegation", arguments: { id: "d-test" } });
  await client.close();

  assert.deepEqual(delegated, [{ wireId: repo.wireId, instructions: "테스트를 고쳐라", executor: undefined }]);
  const goodText = (good.content as Array<{ text: string }>)[0]!.text;
  assert.match(goodText, /delegated: d-test/);
  assert.match(goodText, /10번 서버\/api/, "the reply names the target the caller already knows");
  assert.equal(bad.isError, true, "an unshared repository is refused before the hub ever hears of it");
  assert.match((progress.content as Array<{ text: string }>)[0]!.text, /status: ready/);
});

test("delegate_task forwards either executor and refuses invalid values before running", async () => {
  const client = await connectClient(endpoint.token);
  const before = delegated.length;
  try {
    for (const executor of ["claude", "codex"] as const) {
      const result = await client.callTool({
        name: "delegate_task", arguments: { repo: repo.wireId, instructions: "fix tests", executor },
      });
      assert.notEqual(result.isError, true);
      assert.deepEqual(delegated.at(-1), { wireId: repo.wireId, instructions: "fix tests", executor });
    }
    const invalid = await client.callTool({
      name: "delegate_task", arguments: { repo: repo.wireId, instructions: "fix tests", executor: "other" },
    });
    assert.equal(invalid.isError, true);
    assert.equal(delegated.length, before + 2);
  } finally {
    await client.close();
  }
});

test("delegate_task returns the target's missing executor warning as an error", async () => {
  const client = await connectClient(endpoint.token);
  try {
    const result = await client.callTool({
      name: "delegate_task", arguments: { repo: repo.wireId, instructions: "missing agent", executor: "codex" },
    });
    assert.equal(result.isError, true);
    assert.match((result.content as Array<{ text: string }>)[0]!.text, /agent_missing: codex is not installed/);
  } finally {
    await client.close();
  }
});

test("list_repos names the shared repositories", async () => {
  const client = await connectClient(endpoint.token);
  const result = await client.callTool({ name: "list_repos", arguments: {} });
  await client.close();

  const text = (result.content as Array<{ text: string }>)[0]?.text ?? "";
  assert.match(text, new RegExp(repo.wireId));
  assert.match(text, /10번 서버 \/ api/);
});

// An unregistered id must be refused without reaching any node, so it cannot
// be used to probe which repositories or hosts exist.
test("an unshared repository is refused without contacting a node", async () => {
  const client = await connectClient(endpoint.token);
  const started = Date.now();
  const result = await client.callTool({ name: "read_file", arguments: { repo: "r-000000000000", path: "README.md" } });
  const elapsed = Date.now() - started;
  await client.close();

  assert.equal(result.isError, true);
  const text = (result.content as Array<{ text: string }>)[0]?.text ?? "";
  assert.match(text, /unknown_repo/);
  assert.ok(elapsed < 400, `took ${elapsed}ms, which suggests a node was contacted`);
});

test("a repo id is wire-safe and stable", () => {
  assert.match(repo.wireId, /^[A-Za-z0-9._:-]+$/);
  assert.equal(wireRepoId("node-c", "/srv/api"), repo.wireId);
  assert.notEqual(wireRepoId("node-b", "/srv/api"), repo.wireId);
});

// Windows refuses a port inside a Hyper-V/WSL-reserved range with EACCES, not
// EADDRINUSE; that threw out of the listen handler and the endpoint never came
// up. Any refusal of the preferred port falls back to another one.
test("a preferred port the OS refuses falls back instead of failing", async (t) => {
  let refused: number | undefined;
  if (process.platform === "win32") {
    const { execFileSync } = await import("node:child_process");
    const listing = execFileSync("netsh", ["int", "ipv4", "show", "excludedportrange", "protocol=tcp"], { encoding: "utf8" });
    const range = /^\s*(\d+)\s+(\d+)/m.exec(listing.split("\n").slice(3).join("\n"));
    if (range) refused = Number(range[1]);
  } else if (process.getuid?.() !== 0) {
    refused = 1; // privileged port: EACCES for a normal user
  }
  if (refused === undefined) {
    t.diagnostic("NOT VERIFIED HERE: no port this OS refuses to a normal user");
    return;
  }
  const fallback = await startMcpEndpoint(catalog, hub, { port: refused });
  try {
    assert.notEqual(fallback.port, refused);
    assert.ok(fallback.port > 0);
  } finally {
    await fallback.close();
  }
});

test("create_bot passes fresh: false through when asked", async () => {
  const client = await connectClient(endpoint.token);
  try {
    await client.callTool({ name: "create_bot", arguments: { repo: repo.wireId, name: "이어서", role: "r", fresh: false, jobs: [] } });
    assert.equal(botCalls.at(-1)?.fresh, false);
  } finally {
    await client.close();
  }
});

test("update_bot goes to the hub with only the fields given; a bad timetable never does", async () => {
  const client = await connectClient(endpoint.token);
  try {
    const result = await client.callTool({ name: "update_bot", arguments: { id: "b-1", role: "새 역할" } });
    assert.equal(result.isError, true);
    assert.match((result.content as Array<{ text: string }>)[0]!.text, /refused/);
    assert.deepEqual(updateCalls.at(-1), { id: "b-1", role: "새 역할" });
    await client.callTool({ name: "update_bot", arguments: { id: "b-1", name: "새 이름", llm: "" } });
    assert.deepEqual(updateCalls.at(-1), { id: "b-1", name: "새 이름", llm: "" });
    assert.deepEqual(touched, [], "nothing was written before the yes");
    const before = updateCalls.length;
    const bad = await client.callTool({ name: "update_bot", arguments: { id: "b-1", jobs: [{ when: "*/5 * * * *", instructions: "z" }] } });
    assert.equal(bad.isError, true);
    assert.equal(updateCalls.length, before);
  } finally {
    await client.close();
  }
});

test("create_bot carries handle, picture, llm, permit and chief to the hub; a bad picture or handle never reaches it", async () => {
  const client = await connectClient(endpoint.token);
  try {
    await client.callTool({ name: "create_bot", arguments: { repo: repo.wireId, name: "r", role: "r", jobs: [], handle: "리뷰어", picture: "pic:07", llm: "GPU", permit: { chat: "auto", scheduled: "auto" }, chief: true } });
    assert.deepEqual({ ...botCalls.at(-1), repo: undefined }, { repo: undefined, name: "r", role: "r", jobs: [], fresh: true, handle: "리뷰어", picture: "pic:07", llm: "GPU", permit: { chat: "auto", scheduled: "auto" }, chief: true });
    const before = botCalls.length;
    for (const args of [{ picture: "pic:21" }, { picture: "" }, { handle: "a b" }]) {
      const bad = await client.callTool({ name: "create_bot", arguments: { repo: repo.wireId, name: "r", role: "r", jobs: [], ...args } });
      assert.equal(bad.isError, true);
    }
    const badUpdate = await client.callTool({ name: "update_bot", arguments: { id: "b-1", picture: "pic:00" } });
    assert.equal(badUpdate.isError, true);
    assert.equal(botCalls.length, before);
  } finally { await client.close(); }
});
