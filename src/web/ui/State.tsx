import type { ReactNode } from "react";
import type { Planned, PlannedState } from "../../server/data/model.ts";
import { capital } from "../lib/client.ts";
import { t } from "../lib/language.ts";

export const Alert = ({ children }: { children: ReactNode }) => children ? <p className="alert" role="alert">{children}</p> : null;

/** Until the data is there: why it is not, or that it is coming. */
export const Waiting = ({ data, error }: { data: unknown; error: string | undefined }) =>
  error ? <Alert>{error}</Alert> : data === undefined ? <p className="empty">{t.loading}</p> : null;

/** Shape carries the state, colour only supports it. */
export function Dot({ state }: { state: PlannedState }) {
  return (
    <svg className="dot" viewBox="0 0 16 16" role="img" aria-label={t.states[state]}>
      {state === "confirmed" && <circle cx="8" cy="8" r="6" className="fill" />}
      {state === "supposed" && (
        <>
          <circle cx="8" cy="8" r="5.25" className="ring" />
          <path d="M8 2.75a5.25 5.25 0 0 1 0 10.5z" className="fill" />
        </>
      )}
      {state === "planned" && <circle cx="8" cy="8" r="5.25" className="ring quiet" />}
      {(state === "not_done" || state === "cancelled") && <path d="M4 8h8" className="ring quiet" />}
      {state === "paused" && <path d="M6 4.5v7M10 4.5v7" className="ring quiet" />}
      {state === "unknown" && <circle cx="8" cy="8" r="1.75" className="fill quiet" />}
    </svg>
  );
}

export function Legend({ planned }: { planned: Planned[] }) {
  const shown = (["confirmed", "supposed", "planned", "not_done", "paused", "unknown"] as const).filter((s) => planned.some((p) => p.state === s));
  return (
    <p className="legend">
      {shown.map((s) => <span key={s}><Dot state={s} /> {capital(t.states[s])}</span>)}
    </p>
  );
}

const TURN = 2 * Math.PI * 27;

/** What was told, then what silence lets us suppose, out of everything planned. */
export function Ring({ told, supposed, total }: { told: number; supposed: number; total: number }) {
  const arc = (count: number, before: number) => ({
    strokeDasharray: `${(TURN * count) / total} ${TURN}`,
    transform: `rotate(${(360 * before) / total - 90} 32 32)`,
  });
  return (
    <svg className="ring-week" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="27" className="track" />
      {supposed > 0 && <circle cx="32" cy="32" r="27" className="supposed" {...arc(supposed, told)} />}
      {told > 0 && <circle cx="32" cy="32" r="27" className="told" {...arc(told, 0)} />}
    </svg>
  );
}
