import { t } from "../i18n/i18n.ts";
import type { KeepAwake, PcResources } from "../shared/ipc.ts";

export type { KeepAwake };

const MB = 1024 ** 2;
const GB = 1024 ** 3;

/** 312 MB, 6.1 GB, 112 GB: whole MB under 1 GB, one decimal under 10 GB, whole GB above. */
export function bytesText(n: number): string {
  if (n < GB) return `${Math.round(n / MB)} MB`;
  return n < 10 * GB ? `${(n / GB).toFixed(1)} GB` : `${Math.round(n / GB)} GB`;
}

/** A size inside a pair: one decimal up to 100 GB (a 15.6 GB machine is not "16"), ".0" dropped. */
function pairSide(n: number): string {
  return n < GB || n >= 100 * GB ? bytesText(n) : `${(n / GB).toFixed(1).replace(/\.0$/, "")} GB`;
}

/** "6.1/15.6 GB": the unit said once when both sides share it. */
function pairText(used: number, total: number): string {
  const [number, unit] = pairSide(used).split(" ") as [string, string];
  const whole = pairSide(total);
  return whole.endsWith(unit) ? `${number}/${whole}` : `${number} ${unit}/${whole}`;
}

/**
 * A PC's load in one line; a part that could not be read is left out, and nothing read is "—".
 * CPU is a percent since the last read, so with the rest read and no CPU yet its place shows "CPU —".
 */
export function resourceLine(r: PcResources | null): string {
  if (!r || (!r.memory && r.cpu === undefined && r.diskFree === undefined && !r.gpu)) return "—";
  const parts: string[] = [];
  if (r.memory) parts.push(t("footer.mem", { n: pairText(r.memory.used, r.memory.total) }));
  parts.push(r.cpu === undefined ? t("footer.cpuNone") : t("footer.cpu", { n: Math.round(r.cpu) }));
  if (r.diskFree !== undefined) parts.push(t("footer.disk", { n: bytesText(r.diskFree) }));
  if (r.gpu) parts.push(t("footer.gpu", { n: pairText(r.gpu.used, r.gpu.total) }));
  return parts.join(" · ");
}

/** What this PC's lid was last read as, kept between runs: no lid, or a lid with the switch off or on. */
export type LidMemo = "none" | "off" | "on";

/** A stored memo, or undefined when nothing valid was ever stored. */
export const lidMemo = (stored: string | null): LidMemo | undefined =>
  stored === "none" || stored === "off" || stored === "on" ? stored : undefined;

/** A successful read as a memo: undefined from the OS means no lid. */
export const lidMemoOf = (read: boolean | undefined): LidMemo => (read === undefined ? "none" : read ? "on" : "off");

/**
 * The lid row in the keep-awake menu: what is remembered shows at once (a desktop never sees a row or a
 * spinner), and only a PC never read yet shows the spinner while its first read is out. That read failed: said so,
 * with a way to ask again, or a laptop looks as if it had no such setting.
 */
export const lidRow = (memo: LidMemo | undefined, reading: boolean): "hidden" | "loading" | "failed" | "off" | "on" =>
  memo === "none" ? "hidden" : memo ?? (reading ? "loading" : "failed");
