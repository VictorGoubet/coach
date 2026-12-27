import type { ReactNode } from "react";
import type { State } from "../../server/data/model.ts";
import { capital } from "../lib/client.ts";
import { t } from "../lib/language.ts";

export const Alert = ({ children }: { children: ReactNode }) => children ? <p className="alert" role="alert">{children}</p> : null;

/** Until the data is there: why it is not, or that it is coming. */
export const Waiting = ({ data, error }: { data: unknown; error: string | undefined }) =>
  error ? <Alert>{error}</Alert> : data === undefined ? <p className="empty">{t.loading}</p> : null;

/** Shape carries the state, colour only supports it. */
export function Dot({ state }: { state: State }) {
  return (
    <svg className="dot" viewBox="0 0 16 16" role="img" aria-label={t.states[state]}>
      {state === "done" && <circle cx="8" cy="8" r="6" className="fill" />}
      {state === "assumed" && (
        <>
          <circle cx="8" cy="8" r="5.25" className="ring" />
          <path d="M8 2.75a5.25 5.25 0 0 1 0 10.5z" className="fill" />
        </>
      )}
      {state === "planned" && <circle cx="8" cy="8" r="5.25" className="ring quiet" />}
      {(state === "missed" || state === "cancelled") && <path d="M4 8h8" className="ring quiet" />}
      {state === "paused" && <path d="M6 4.5v7M10 4.5v7" className="ring quiet" />}
      {state === "unknown" && <circle cx="8" cy="8" r="1.75" className="fill quiet" />}
    </svg>
  );
}

/** What fits under a day. */
const DOTS = 3;

export const Dots = ({ of }: { of: { id: number; state: State }[] }) => of.slice(0, DOTS).map((x) => <Dot key={x.id} state={x.state} />);

export function Legend({ states }: { states: State[] }) {
  const shown = (["done", "assumed", "planned", "missed", "unknown"] as const).filter((s) => states.includes(s));
  return (
    <p className="legend">
      {shown.map((s) => <span key={s}><Dot state={s} /> {capital(t.states[s])}</span>)}
    </p>
  );
}
