import { useEffect, useState } from "react";
import { api } from "./client.ts";
import { t } from "./language.ts";

const able = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
/** An iPhone only notifies from the home screen. */
const toInstall = () => /iPhone|iPad/.test(navigator.userAgent) && !matchMedia("(display-mode: standalone)").matches;
const listening = async () => (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;

/** One question at the end of the day, in this browser only. */
export function Reminders() {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (able()) listening().then((found) => setOn(found !== null), () => {});
  }, []);
  const turnOn = async () => {
    if ((await Notification.requestPermission()) !== "granted") return setError(t.reminders.blocked);
    const { key } = await api<{ key: string }>("notifications");
    await navigator.serviceWorker.register("/sw.js");
    const { pushManager } = await navigator.serviceWorker.ready;
    const found = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    try {
      await api("notifications", { method: "POST", body: found.toJSON() });
      setOn(true);
    } catch (e) {
      await found.unsubscribe();
      throw e;
    }
  };
  const turnOff = async () => {
    const found = await listening();
    if (found) {
      await api("notifications", { method: "DELETE", body: { endpoint: found.endpoint } });
      await found.unsubscribe();
    }
    setOn(false);
  };
  const change = (wanted: boolean) => {
    setBusy(true);
    setError("");
    (wanted ? turnOn() : turnOff()).catch((e: Error) => setError(e.message || t.errors.unknown)).finally(() => setBusy(false));
  };
  return (
    <>
      <h2 className="group">{t.reminders.title}</h2>
      <section className="documents">
        <label className="line">{t.reminders.turn_on}<input type="checkbox" checked={on} disabled={busy || !able()} onChange={(e) => change(e.target.checked)} /></label>
      </section>
      {error && <p className="alert">{error}</p>}
      <p className="note">{able() ? t.reminders.note : toInstall() ? t.reminders.install : t.reminders.unsupported}</p>
    </>
  );
}
