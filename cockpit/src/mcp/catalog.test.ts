import { test } from "node:test";
import assert from "node:assert/strict";

import { reachableRepo, readSource, selectSharedRepos, wireRepoId, type CandidateRepo } from "./catalog.ts";

const candidate = (ownerNodeId: string, path: string, label: string): CandidateRepo => ({
  ownerNodeId,
  wireId: wireRepoId(ownerNodeId, path),
  label,
  nodeLabel: ownerNodeId,
  root: path,
  salt: "salt",
  kind: "folder",
});

const all = [
  candidate("A", "C:/projects/web", "web"),
  candidate("B", "/Users/admin/work/api", "api"),
  candidate("C", "/srv/infra", "infra"),
];
const idOf = (owner: string, path: string) => wireRepoId(owner, path);

// Default deny: without an explicit grant a node sees nothing, so a connection
// that was never drawn cannot quietly exist.
test("a node with no grants sees nothing", () => {
  assert.deepEqual(selectSharedRepos(all, "C", new Set()), []);
});

test("a node sees exactly what was granted to it", () => {
  const granted = new Set([idOf("B", "/Users/admin/work/api")]);

  const visible = selectSharedRepos(all, "C", granted);

  assert.deepEqual(
    visible.map((repo) => repo.label),
    ["api"],
  );
});

// The map is supposed to mean something: granting B's repository to C must not
// also hand it to B's neighbours.
test("a grant applies to one consumer only", () => {
  const granted = new Set([idOf("B", "/Users/admin/work/api")]);

  assert.deepEqual(selectSharedRepos(all, "A", granted).map((r) => r.label), ["api"]);
  assert.deepEqual(selectSharedRepos(all, "B", granted), [], "B holds it already");
});

// A node can read its own disk without Lepons; listing it back would bury the
// grants that actually matter.
test("a node never sees its own repositories", () => {
  const granted = new Set(all.map((repo) => repo.wireId));

  const visible = selectSharedRepos(all, "B", granted);

  assert.deepEqual(
    visible.map((repo) => repo.label).sort(),
    ["infra", "web"],
  );
});

test("a stale grant for a repository that no longer exists is ignored", () => {
  const granted = new Set(["r-deadbeefdead", idOf("A", "C:/projects/web")]);

  const visible = selectSharedRepos(all, "C", granted);

  assert.deepEqual(
    visible.map((repo) => repo.label),
    ["web"],
  );
});

test("the owner id does not leak into what the node receives", () => {
  const granted = new Set([idOf("A", "C:/projects/web")]);

  const [visible] = selectSharedRepos(all, "C", granted);

  assert.ok(visible);
  assert.equal("ownerNodeId" in visible, false);
});

// Every connected PC has an endpoint now, lines or none: a wire id (an unsalted hash of node and path) must not be
// enough to delegate into a folder that was never shared to the caller.
test("a node reaches only its own repositories and those granted to it", () => {
  const web = idOf("A", "C:/projects/web");
  assert.equal(reachableRepo(all, "C", new Set(), web), undefined, "no grant, another PC's folder");
  assert.equal(reachableRepo(all, "C", new Set([web]), web)?.label, "web");
  assert.equal(reachableRepo(all, "A", new Set(), web)?.label, "web", "its own");
  assert.equal(reachableRepo(all, "C", new Set(["r-deadbeefdead"]), "r-deadbeefdead"), undefined);
});

test("a read names the folder's project; agent data has none", () => {
  const folder: CandidateRepo = { ...candidate("srv", "/srv/api", "api-server"), repoId: "r1", nodeLabel: "build-server" };
  const data: CandidateRepo = { ...candidate("srv", "/home/.claude", "Claude data"), kind: "agentData", nodeLabel: "build-server" };
  assert.deepEqual(readSource([folder, data], folder.wireId), { source: "srv::r1", sourceNode: "build-server", sourceLabel: "api-server" });
  assert.deepEqual(readSource([folder, data], data.wireId), { sourceNode: "build-server", sourceLabel: "Claude data" });
  assert.equal(readSource([folder, data], "r-unknown"), undefined);
});
