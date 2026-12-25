import { type ChangeEvent, useRef, useState } from "react";
import type { Photo } from "../server/store.ts";
import { api, capital, fullDay, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";

const MAX_SIDE = 2048;

/** Resizes and re-encodes, which also drops the place where the photo was taken. */
async function prepare(file: File): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const ratio = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * ratio);
  canvas.height = Math.round(image.height * ratio);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("conversion"))), "image/jpeg", 0.88));
}

const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export function Photos() {
  const { data, error, reload } = useApi<Photo[]>("photos");
  const [day, setDay] = useState(localToday);
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<Photo | null>(null);
  const add = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    try {
      for (const [i, file] of files.entries()) {
        setStatus(`Envoi ${i + 1} sur ${files.length}…`);
        const photo = await prepare(file).catch(() => {
          throw new Error("Cette photo ne peut pas être lue. Essaie en JPEG ou PNG.");
        });
        await api(`photos?day=${day}`, { method: "POST", body: photo });
      }
      setStatus("");
    } catch (e) {
      setStatus((e as Error).message);
    }
    reload();
  };
  const days = Map.groupBy(data ?? [], (p) => p.day);
  return (
    <>
      <header className="with-action">
        <h1>Photos</h1>
        <label className="round" aria-label="Ajouter des photos"><Icon name="add" /><input type="file" accept="image/*" multiple onChange={add} /></label>
      </header>
      <div className="period"><label>Date des photos ajoutées <input type="date" value={day} max={localToday()} onChange={(e) => setDay(e.target.value || localToday())} /></label></div>
      {(status || error) && <p className="alert" role="status">{status || error}</p>}
      {data?.length === 0 && <p className="empty">Aucune photo. Elles restent privées, sur ta plateforme.</p>}
      {[...days].map(([d, photos]) => (
        <div key={d}>
          <h2 className="group">{capital(fullDay(d))}</h2>
          <div className="gallery">
            {photos.map((p) => (
              <button key={p.id} onClick={() => setOpen(p)}>
                <img src={`/api/photos/${p.id}/file`} alt={p.caption || `Photo du ${fullDay(d)}`} loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      ))}
      {data !== undefined && data.length > 0 && <p className="note">Même endroit, même lumière, même pose : l'évolution se voit mieux.</p>}
      {open && <Viewer photo={open} onClose={(changed) => (setOpen(null), changed && reload())} />}
    </>
  );
}

function Viewer({ photo, onClose }: { photo: Photo; onClose: (changed: boolean) => void }) {
  const opened = useRef(false);
  const show = (dialog: HTMLDialogElement | null) => {
    if (dialog && !opened.current) (dialog.showModal(), (opened.current = true));
  };
  return (
    <dialog className="viewer" ref={show} onCancel={() => onClose(false)}>
      <div>
        <button className="round" aria-label="Fermer" onClick={() => onClose(false)}><Icon name="close" /></button>
        <img src={`/api/photos/${photo.id}/file`} alt={photo.caption || "Photo"} />
        <footer>
          <p>{photo.caption || capital(fullDay(photo.day))}</p>
          <Confirm
            label="Supprimer" question="Supprimer définitivement cette photo ?"
            onConfirm={() => api("forget", { method: "POST", body: { photos: [photo.id] } }).then(() => onClose(true))}
          />
        </footer>
      </div>
    </dialog>
  );
}
