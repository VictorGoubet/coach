import { useRef, useState } from "react";
import { t } from "./language.ts";

export function Confirm(props: { label: string; question: string; onConfirm: () => Promise<unknown> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  return (
    <>
      <button className="danger" onClick={() => (setError(""), dialog.current!.showModal())}>{props.label}</button>
      <dialog ref={dialog}>
        <p>{props.question}</p>
        {error && <p className="alert">{error}</p>}
        <div className="actions">
          <button onClick={() => dialog.current!.close()}>{t.keep}</button>
          <button className="danger" onClick={() => props.onConfirm().then(() => dialog.current?.close(), (e: Error) => setError(e.message))}>
            {props.label}
          </button>
        </div>
      </dialog>
    </>
  );
}
