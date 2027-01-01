// Claude Code hook input -> card data, and a card's answer -> the hook's stdout JSON. Pure; no Node imports.
import type { HookAnswer, HookCard } from "../shared/ipc.ts";

/** Empty decision: Claude carries on as if no hook existed (the terminal asks). */
export const RELEASE = "{}";

type Obj = Record<string, unknown>;
type Card = HookCard extends infer C ? (C extends unknown ? Omit<C, "id" | "session"> : never) : never;
type Questions = Extract<HookCard, { kind: "ask" }>["questions"];

const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** A workflow as Claude's own dialog names it, from its script's `meta`: not the script itself, code a phone cannot be read on. */
function workflowOf(input: Obj): string | undefined {
  const script = str(input.script) ?? "";
  const said = (key: string) => new RegExp(`\\b${key}\\s*:\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\\\])+)\\1`).exec(script)?.[2]?.replace(/\\(.)/g, "$1");
  return [said("name") ?? str(input.name) ?? str(input.scriptPath)?.split(/[\\/]/).at(-1), said("description")].filter(Boolean).join(" — ").slice(0, 2000) || undefined;
}

function targetOf(tool: string, input: Obj): string {
  if (tool === "Workflow") return workflowOf(input) ?? JSON.stringify(input).slice(0, 2000);
  const key = tool === "Bash" ? "command" : tool === "NotebookEdit" ? "notebook_path" : tool === "WebFetch" ? "url" : ["Edit", "Write", "Read"].includes(tool) ? "file_path" : "";
  return str(input[key]) ?? JSON.stringify(input).slice(0, 2000);
}

// Only addRules is echoed: setMode would switch the whole session's mode, and addDirectories alone makes "always" act like "allow once".
const echoable = (suggestions: unknown): unknown[] => (Array.isArray(suggestions) ? suggestions.filter((s) => obj(s)?.type === "addRules") : []);

function alwaysOf(suggestions: unknown): string | undefined {
  if (!Array.isArray(suggestions)) return undefined;
  const parts: string[] = [];
  for (const s of suggestions) {
    const o = obj(s);
    if (!o) continue;
    if (o.type === "addRules" && Array.isArray(o.rules)) {
      for (const r of o.rules) {
        const rule = obj(r);
        const name = str(rule?.toolName);
        if (name) parts.push(str(rule?.ruleContent) ? `${name}(${rule?.ruleContent})` : name);
      }
    }
  }
  return parts.length ? parts.join(" · ") : undefined;
}

function questionsOf(input: Obj): Questions | undefined {
  const qs = obj(input.tool_input)?.questions;
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > 4) return undefined;
  const out: Questions = [];
  for (const q of qs) {
    const o = obj(q);
    if (!o || typeof o.header !== "string" || typeof o.question !== "string" || !Array.isArray(o.options) || o.options.length < 1 || o.options.length > 4) return undefined;
    const options: Questions[number]["options"] = [];
    for (const opt of o.options) {
      const p = obj(opt);
      if (!p || typeof p.label !== "string") return undefined;
      options.push(typeof p.description === "string" ? { label: p.label, description: p.description } : { label: p.label });
    }
    out.push({ header: o.header, question: o.question, multiSelect: o.multiSelect === true, options });
  }
  return out;
}

/** undefined: no card, release. */
export function hookCardOf(input: unknown): Card | undefined {
  const i = obj(input);
  if (!i) return undefined;
  if (i.hook_event_name === "PermissionRequest") {
    const tool = str(i.tool_name);
    const ti = obj(i.tool_input);
    if (!tool || !ti || tool === "AskUserQuestion" || tool === "ExitPlanMode") return undefined;
    const always = alwaysOf(echoable(i.permission_suggestions));
    const why = str(ti.description);
    return { kind: "permission", tool, target: targetOf(tool, ti), ...(why ? { why } : {}), ...(always ? { always } : {}) };
  }
  if (i.hook_event_name === "PreToolUse" && i.tool_name === "AskUserQuestion") {
    const questions = questionsOf(i);
    return questions && { kind: "ask", questions };
  }
  return undefined;
}

const out = (hookEventName: string, rest: Obj) => JSON.stringify({ hookSpecificOutput: { hookEventName, ...rest } });

/** The hook's stdout; RELEASE when the answer does not fit the input. */
export function hookReply(input: unknown, answer: HookAnswer): string {
  const card = hookCardOf(input);
  const i = obj(input);
  if (!card || !i) return RELEASE;
  if (card.kind === "permission") {
    if (answer.do === "allow") return out("PermissionRequest", { decision: { behavior: "allow" } });
    if (answer.do === "deny") return out("PermissionRequest", { decision: { behavior: "deny", message: "The user denied this in Lepons." } });
    if (answer.do === "always" && card.always) return out("PermissionRequest", { decision: { behavior: "allow", updatedPermissions: echoable(i.permission_suggestions) } });
    return RELEASE;
  }
  if (answer.do !== "answers") return RELEASE;
  const asked = new Set(card.questions.map((q) => q.question));
  for (const [q, a] of Object.entries(answer.answers)) if (!asked.has(q) || typeof a !== "string") return RELEASE;
  // The original questions array goes back untouched, as Claude measured it.
  return out("PreToolUse", { permissionDecision: "allow", updatedInput: { questions: obj(i.tool_input)?.questions, answers: answer.answers } });
}
