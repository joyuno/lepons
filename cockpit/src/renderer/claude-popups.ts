import { t } from "../i18n/i18n.ts";
import { configEditable, configLine, DEFAULT_MODES, OUTPUT_STYLES, ruleProblem, type ClaudeSettingsView, type ConfigKey, type DefaultMode, type RuleList, type SettingsEdit, type SettingsEditResult, type SettingsFileView } from "../agent/claude-config.ts";
import { buttons } from "./automation.ts";
import { dialogShell } from "./dialog-shell.ts";

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};

const LISTS: readonly RuleList[] = ["allow", "ask", "deny"];
const listLabel = (list: RuleList) => list === "allow" ? t("chat.rules.allow") : list === "ask" ? t("chat.rules.ask") : t("chat.rules.deny");
/** What an edit that was refused says: nothing was written, or (changed) the file is shown again as it is now. */
const refusal = (error: Extract<SettingsEditResult, { ok: false }>["error"]): string => ({
  changed: t("chat.rules.changed"),
  unparsable: t("chat.rules.unparsable"),
  unreadable: t("chat.rules.unreadable"),
  bad_rule: t("chat.rules.badRule"),
  write_failed: t("chat.rules.failed"),
})[error];
const broken = (file: SettingsFileView) => file.state === "unparsable" || file.state === "unreadable";

/**
 * /permissions: Claude's allow, ask and deny rules, one section a settings file, each with an × that removes it, and a
 * form that adds one. Every edit goes to main, which reads the file again first; the list is then read again, so what
 * it shows is the file, saved or not. One edit at a time.
 */
export function openPermissionsDialog(deps: { load(): Promise<ClaudeSettingsView | undefined>; edit(edit: SettingsEdit): Promise<SettingsEditResult>; terminal(): void }): void {
  const { dialog, head, body, foot } = dialogShell();
  head.textContent = t("chat.rules.title");
  dialog.setAttribute("aria-label", head.textContent);

  const note = make("p", "setNote bad");
  note.hidden = true;
  const say = (text = "") => {
    note.textContent = text;
    note.hidden = !text;
  };
  // Shown right to left: 닫기 last.
  foot.replaceChildren(note, buttons([t("common.close"), () => dialog.close()], [t("chat.openTerminal"), () => {
    dialog.close();
    deps.terminal();
  }]));

  // The add form lives across reloads, so a refused rule stays typed for another go.
  const scope = make("select");
  const list = make("select");
  for (const each of LISTS) list.append(new Option(listLabel(each), each));
  const rule = make("input");
  rule.type = "text";
  rule.placeholder = t("chat.rules.rulePlaceholder");
  rule.setAttribute("aria-label", t("chat.rules.rulePlaceholder"));
  const add = make("button", "autoBtn", t("chat.rules.add"));
  add.type = "submit";
  const form = make("form", "permAdd");
  form.append(scope, list, rule, add);

  let busy = false;
  // No file Lepons will write (all broken): nothing to add to.
  const canAdd = () => scope.value && !busy ? add.removeAttribute("aria-disabled") : add.setAttribute("aria-disabled", "true");
  const run = async (edit: SettingsEdit) => {
    if (busy) return;
    busy = true;
    say();
    for (const button of dialog.querySelectorAll(".permRule button, .permAdd button")) button.setAttribute("aria-disabled", "true");
    let result: SettingsEditResult = { ok: false, error: "write_failed" };
    try {
      result = await deps.edit(edit).catch((): SettingsEditResult => ({ ok: false, error: "write_failed" }));
      show(await deps.load().catch(() => undefined));
    } finally {
      busy = false;
    }
    canAdd();
    if (!result.ok) say(refusal(result.error));
    else if ("add" in edit) rule.value = "";
    if (!dialog.contains(document.activeElement)) rule.focus();
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy || !scope.value) return;
    if (ruleProblem(rule.value)) return say(t("chat.rules.badRule"));
    void run({ scope: scope.value as SettingsFileView["scope"], list: list.value as RuleList, add: rule.value.trim() });
  });

  const section = (file: SettingsFileView): HTMLElement => {
    const box = make("section", "permFile");
    box.append(make("h3", "", t(`chat.scope.${file.scope}`)));
    if (file.scope === "project") box.append(make("p", "setNote", t("chat.rules.sharedNote")));
    if (broken(file)) {
      box.append(make("p", "setNote bad", t(file.state === "unparsable" ? "chat.rules.unparsable" : "chat.rules.unreadable")));
      return box;
    }
    const rows = LISTS.flatMap((each) => file.rules[each].map(({ index, shown }) => {
      const row = make("div", "permRule");
      const remove = make("button", "autoIb", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", t("chat.rules.removeLabel", { rule: shown }));
      remove.addEventListener("click", () => void run({ scope: file.scope, list: each, remove: { index, shown } }));
      row.append(make("span", each === "deny" ? "permBadge deny" : "permBadge", listLabel(each)), make("code", "", shown), remove);
      return row;
    }));
    box.append(...(rows.length > 0 ? rows : [make("p", "setNote", t("chat.rules.none"))]));
    return box;
  };

  const show = (view: ClaudeSettingsView | undefined) => {
    if (!view) return body.replaceChildren(make("p", "setNote", t("chat.mcpUnread")));
    // A file Lepons will not write is no choice; the pick stays where it was while it still can be.
    const was = scope.value;
    scope.replaceChildren(...view.files.map((file) => {
      const option = new Option(t(`chat.scope.${file.scope}`), file.scope);
      option.disabled = broken(file);
      return option;
    }));
    const open = view.files.filter((file) => !broken(file)).map((file) => file.scope as string);
    scope.value = open.includes(was) ? was : open.includes("local") ? "local" : open[0] ?? "";
    body.replaceChildren(make("p", "setNote", t("chat.rules.hint")), ...view.files.map(section), form);
    canAdd();
  };

  dialog.addEventListener("close", () => dialog.remove());
  body.replaceChildren(make("p", "setNote", t("chat.mcpChecking")));
  dialog.showModal();
  void deps.load().catch(() => undefined).then((view) => {
    show(view);
    if (view) rule.focus();
  });
}

/**
 * /config: Claude's most-used settings. Auto-compact, answer style and language go to the session as Claude's own
 * `/config key=value`, which picks the file and applies at once; the default permission mode, which that line does not
 * change, is written to the user's settings file and takes a restart. A setting a higher file decides is shown, locked.
 * `send` and `restart` give a note when they could not go.
 */
export function openConfigDialog(deps: { view: ClaudeSettingsView; send(line: string): string | undefined; setMode(mode: DefaultMode): Promise<SettingsEditResult>; restart(): string | undefined; terminal(): void }): void {
  const { dialog, head, body, foot } = dialogShell();
  head.textContent = t("chat.cfg.title");
  dialog.setAttribute("aria-label", head.textContent);
  const { config } = deps.view;

  const note = make("p", "setNote");
  note.hidden = true;
  const say = (text = "", bad = false) => {
    note.textContent = text;
    note.hidden = !text;
    note.classList.toggle("bad", bad);
  };
  /** True when the line was typed; the foot says how it went. */
  const sent = (line: string): boolean => {
    const why = deps.send(line);
    say(why ?? t("chat.cfg.sent"), why !== undefined);
    return why === undefined;
  };
  const row = (key: ConfigKey, name: string, control: HTMLElement, hint?: string): HTMLDivElement => {
    const box = make("div", "cfgRow");
    box.append(make("span", "cfgName", name), control);
    const { from } = config[key];
    if (from && !configEditable(key, from)) {
      for (const each of box.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>("button, input, select")) each.disabled = true;
      box.append(make("p", "setNote", t("chat.cfg.fromScope", { scope: t(`chat.scope.${from}`) })));
    }
    if (hint) box.append(make("p", "setNote", hint));
    return box;
  };
  /** A select of `values`, plus the current one as it is written when it is none of them. */
  const choice = (name: string, values: readonly string[], label: (value: string) => string, current: string) => {
    const select = make("select");
    select.setAttribute("aria-label", name);
    for (const each of values) select.append(new Option(label(each), each));
    if (!values.includes(current)) select.append(new Option(current, current));
    select.value = current;
    return select;
  };

  const modeName = t("chat.cfg.mode");
  const mode = choice(modeName, DEFAULT_MODES, (each) => t(`chat.cfg.mode.${each}`), config.defaultMode.value ?? "default");
  let modeWas = mode.value;
  const restart = make("button", "autoBtn", t("chat.cfg.restart"));
  restart.type = "button";
  restart.addEventListener("click", () => {
    const why = deps.restart();
    if (why === undefined) dialog.close();
    else say(why, true);
  });
  const next = make("div", "cfgNext");
  next.hidden = true;
  next.append(make("p", "setNote", t("chat.cfg.modeNext")), restart);
  mode.addEventListener("change", () => {
    // The mode as written that is none of the list (bypassPermissions) is not written back.
    const picked = DEFAULT_MODES.find((each) => each === mode.value);
    if (!picked) return;
    mode.disabled = true;
    void deps.setMode(picked).catch((): SettingsEditResult => ({ ok: false, error: "write_failed" })).then((result) => {
      mode.disabled = false;
      if (!result.ok) {
        mode.value = modeWas;
        return say(refusal(result.error), true);
      }
      modeWas = picked;
      say();
      next.hidden = false;
    });
  });
  const modeRow = row("defaultMode", modeName, mode, t("chat.cfg.bypassNote"));
  modeRow.append(next);

  const compactName = t("chat.cfg.autoCompact");
  let compact = config.autoCompact.value !== "false";
  const compactSwitch = make("button", "switch");
  compactSwitch.type = "button";
  compactSwitch.setAttribute("role", "switch");
  compactSwitch.setAttribute("aria-label", compactName);
  compactSwitch.setAttribute("aria-checked", String(compact));
  compactSwitch.append(make("i"));
  compactSwitch.addEventListener("click", () => {
    const line = configLine("autoCompact", String(!compact));
    if (line !== undefined && sent(line)) compact = !compact;
    compactSwitch.setAttribute("aria-checked", String(compact));
  });

  const styleName = t("chat.cfg.outputStyle");
  const style = choice(styleName, OUTPUT_STYLES, (each) => t(`chat.cfg.style.${each}`), config.outputStyle.value ?? "default");
  let styleWas = style.value;
  style.addEventListener("change", () => {
    // A style of the person's own is shown, not sent.
    const line = configLine("outputStyle", style.value);
    if (line === undefined || sent(line)) styleWas = style.value;
    else style.value = styleWas;
  });

  const languageName = t("chat.cfg.language");
  const language = make("input");
  language.type = "text";
  language.placeholder = t("chat.cfg.languagePlaceholder");
  language.setAttribute("aria-label", languageName);
  language.value = config.language.value ?? "";
  let languageWas = language.value;
  const apply = make("button", "autoBtn", t("chat.cfg.apply"));
  apply.type = "submit";
  const languageForm = make("form", "cfgPair");
  languageForm.append(language, apply);
  languageForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const line = configLine("language", language.value.trim());
    if (line === undefined) return say(t("chat.cfg.badLanguage"), true);
    if (sent(line)) languageWas = language.value.trim();
    else language.value = languageWas;
  });

  body.replaceChildren(
    modeRow,
    row("autoCompact", compactName, compactSwitch, t("chat.cfg.autoCompactHint")),
    row("outputStyle", styleName, style),
    row("language", languageName, languageForm),
  );
  // Shown right to left: 닫기 last.
  const footText = make("div", "cfgFootText");
  footText.append(note, make("p", "setNote", t("chat.cfg.terminalHint")));
  foot.replaceChildren(footText, buttons([t("common.close"), () => dialog.close()], [t("chat.openTerminal"), () => {
    dialog.close();
    deps.terminal();
  }]));
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
}
