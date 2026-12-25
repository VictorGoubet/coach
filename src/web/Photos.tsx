import { type ChangeEvent, useRef, useState } from "react";
import type { Photo } from "../server/store.ts";
import { api, capital, fullDay, shortDay, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";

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
        setStatus(t.sending(i + 1, files.length));
        const photo = await prepare(file).catch(() => {
          throw new Error(t.errors.photo_unreadable);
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
      <a className="back" href="#me"><Icon name="back" />{t.tabs.me}</a>
      <header className="with-action">
        <h1>{t.photos}</h1>
        <label className="round" aria-label={t.add_photos}><Icon name="add" /><input type="file" accept="image/*" multiple onChange={add} /></label>
      </header>
      <div className="period"><label>{t.photo_date} <input type="date" value={day} max={localToday()} onChange={(e) => setDay(e.target.value || localToday())} /></label></div>
      {(status || error) && <p className="alert" role="status">{status || error}</p>}
      {data?.length === 0 && <p className="empty">{t.no_photos}</p>}
      {[...days].map(([d, photos]) => (
        <div key={d}>
          <h2 className="group">{capital(fullDay(d))}</h2>
          <div className="gallery">
            {photos.map((p) => (
              <button key={p.id} onClick={() => setOpen(p)}>
                <img src={`/api/photos/${p.id}/file`} alt={p.caption || t.photo_of(fullDay(d))} loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      ))}
      {data !== undefined && data.length > 0 && <p className="note">{t.photo_advice}</p>}
      {open && <Viewer photo={open} onClose={(changed) => (setOpen(null), changed && reload())} />}
    </>
  );
}

/** The latest ones, next to the silhouette they help to draw. Quiet, it shows none of them. */
export function LatestPhotos({ quiet }: { quiet: boolean }) {
  const { data } = useApi<Photo[]>("photos");
  if (!data) return null;
  return (
    <a className="latest" href="#photos">
      {(quiet || !data.length) && <Icon name="photos" />}
      {!quiet && data.slice(0, 3).map((p) => <img key={p.id} src={`/api/photos/${p.id}/file`} alt="" />)}
      <span><b>{t.your_photos}</b><span className="note">{data.length ? t.photos_since(data.length, shortDay(data[0]!.day)) : quiet ? t.no_photos : t.photos_why}</span></span>
      <Icon name="next" />
    </a>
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
        <button className="round" aria-label={t.close} onClick={() => onClose(false)}><Icon name="close" /></button>
        <img src={`/api/photos/${photo.id}/file`} alt={photo.caption || t.photo} />
        <footer>
          <p>{photo.caption || capital(fullDay(photo.day))}</p>
          <Confirm
            label={t.delete} question={t.delete_photo}
            onConfirm={() => api("forget", { method: "POST", body: { photos: [photo.id] } }).then(() => onClose(true))}
          />
        </footer>
      </div>
    </dialog>
  );
}
