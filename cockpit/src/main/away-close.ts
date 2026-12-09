/**
 * 자리를 오래 비우면 원격 연결 닫기: how long a locked or suspended PC waits
 * before its remote tmux sessions are parked. Off until picked (12/07).
 */
export const AWAY_CLOSE = ["off", "2h", "8h"] as const;
export type AwayClose = (typeof AWAY_CLOSE)[number];

/** The kept choice as one the setting offers; off for anything else. */
export const awayClose = (stored: unknown): AwayClose => AWAY_CLOSE.find((value) => value === stored) ?? "off";

/** Minutes before parking; 0 is never. */
export const awayCloseMinutes = (stored: unknown): number => ({ off: 0, "2h": 120, "8h": 480 })[awayClose(stored)];
