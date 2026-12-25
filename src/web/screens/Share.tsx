import { useEffect, useState } from "react";
import type { AxisKey, Profile, Rank } from "../../server/progress/profile.ts";
import { t } from "../lib/language.ts";
import { portrait, shapeOf } from "../parts/Silhouette.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";
import { COLORS, useRanked } from "./Rank.tsx";

type Part = "silhouette" | "rank" | "figures" | "clear";
interface Figure {
  value: string;
  label: string;
}
const [WIDTH, HEIGHT] = [1080, 1920];
/** Endurance is a share of people of the same age and sex: worth saying from the better half on. */
const AHEAD = 50;
const FONT = '-apple-system, system-ui, "SF Pro Display", "Segoe UI", Roboto, sans-serif';

/** The same four for everyone, on the same scale, whatever the sport or the goal. Nothing says a weight or a share of fat. */
const SCORES: { key: keyof typeof t.me.story; axes: AxisKey[] }[] = [
  { key: "endurance", axes: ["endurance"] },
  { key: "activity", axes: ["activity"] },
  { key: "regularity", axes: ["regularity"] },
  { key: "body", axes: ["composition", "muscle"] },
];

function figuresOf(rank: Rank): Figure[] {
  return SCORES.map(({ key, axes }) => {
    const known = rank.axes.filter((a) => axes.includes(a.key));
    return { value: known.length ? String(Math.round(known.reduce((sum, a) => sum + a.score, 0) / known.length)) : "?", label: t.me.story[key] };
  });
}

/** A story, 9 by 16, with room left at both ends for what the app puts over it. */
function draw(profile: Profile, on: Record<Part, boolean>): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [WIDTH, HEIGHT];
  const c = canvas.getContext("2d")!;
  const { grade, ladder, score, axes } = profile.rank!;
  const [light, dark] = COLORS[grade]!;
  const { letter, name } = t.me.grades[grade]!;
  const middle = WIDTH / 2;
  const write = (text: string, x: number, y: number, size: number, weight = 700, color = "#ffffff", widest = WIDTH - 160) => {
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillStyle = color;
    c.fillText(text, x, y, widest);
  };
  const badge = (x: number, y: number, side: number) => {
    const paint = c.createLinearGradient(x, y, x + side * 0.6, y + side);
    paint.addColorStop(0, light);
    paint.addColorStop(1, dark);
    c.fillStyle = paint;
    c.beginPath();
    c.roundRect(x, y, side, side, side * 0.29);
    c.fill();
    c.textBaseline = "middle";
    write(letter, x + side / 2, y + side * 0.53, side * 0.5, 800, "#ffffff", side * 0.8);
    c.textBaseline = "alphabetic";
  };
  c.textAlign = "center";

  if (!on.clear) {
    c.fillStyle = "#0b0b0d";
    c.fillRect(0, 0, WIDTH, HEIGHT);
    const glow = c.createRadialGradient(middle, 760, 40, middle, 760, 900);
    glow.addColorStop(0, `${light}66`);
    glow.addColorStop(0.5, `${dark}40`);
    glow.addColorStop(1, "#0b0b0d00");
    c.fillStyle = glow;
    c.fillRect(0, 0, WIDTH, HEIGHT);
  } else {
    // Over someone's photo, the words must stay readable.
    c.shadowColor = "#000000aa";
    c.shadowBlur = 18;
  }

  c.lineWidth = 13;
  c.lineCap = "round";
  c.strokeStyle = "#ff5a2b";
  c.beginPath();
  c.arc(middle - 92, 264, 28, -Math.PI / 2, Math.PI * 1.1);
  c.stroke();
  c.textAlign = "left";
  write("Coach", middle - 44, 284, 58, 750);
  c.textAlign = "center";

  const body = on.silhouette && profile.body ? portrait(shapeOf(profile.body, profile.person), 900) : null;
  if (body) c.drawImage(body, middle - body.width / 2, 350);
  else if (on.rank) badge(middle - 210, 590, 420);

  if (on.rank) {
    c.font = `800 104px ${FONT}`;
    const side = body ? 132 : 0;
    const total = side + (side && 34) + Math.min(c.measureText(name).width, 700);
    if (side) badge(middle - total / 2, 1292, side);
    c.textAlign = "left";
    write(name, middle - total / 2 + (side && side + 34), 1396, 104, 800, "#ffffff", 700);
    c.textAlign = "center";
    const [bar, gap] = [46, 8];
    const outOf = `${score} / 100`;
    c.font = `800 48px ${FONT}`;
    const said = c.measureText(outOf).width;
    const start = middle - (ladder.length * (bar + gap) + 24 + said) / 2;
    ladder.forEach((_, i) => {
      c.fillStyle = i <= grade ? light : "#ffffff2e";
      c.beginPath();
      c.roundRect(start + i * (bar + gap), 1464, bar, 12, 6);
      c.fill();
    });
    c.textAlign = "left";
    write(outOf, start + ladder.length * (bar + gap) + 24, 1487, 48, 800);
    c.textAlign = "center";
  }
  if (on.figures) {
    const figures = figuresOf(profile.rank!);
    const column = (WIDTH - 120) / figures.length;
    figures.forEach(({ value, label }, i) => {
      const x = 60 + column * (i + 0.5);
      write(value, x, 1604, 76, 800, "#ffffff", column - 24);
      write(label, x, 1650, 30, 600, "#ffffffa6", column - 24);
    });
    const endurance = axes.find((a) => a.key === "endurance")?.score ?? 0;
    if (endurance >= AHEAD) write(t.me.leading(Math.max(1, 100 - Math.floor(endurance))), middle, 1716, 32, 600, light);
  }
  return canvas;
}

export function Share() {
  const { data: profile, error } = useRanked();
  const [on, setOn] = useState<Record<Part, boolean>>({ silhouette: true, rank: true, figures: true, clear: false });
  const [image, setImage] = useState<{ file: File; url: string }>();
  useEffect(() => {
    if (!profile?.rank) return;
    let url: string | undefined;
    let gone = false;
    draw(profile, on).toBlob((blob) => {
      if (!blob || gone) return;
      url = URL.createObjectURL(blob);
      setImage({ file: new File([blob], "coach.png", { type: "image/png" }), url });
    }, "image/png");
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [profile, on]);
  const parts = (["silhouette", "rank", "figures", "clear"] as const).filter((part) => part !== "silhouette" || profile?.body);
  const shares = image && navigator.canShare?.({ files: [image.file] });
  return (
    <>
      <a className="back" href="#me"><Icon name="back" />{t.tabs.me}</a>
      <header><h1>{t.me.share_title}</h1></header>
      <Waiting data={image} error={error} />
      {image && (
        <>
          <img className="story" src={image.url} alt={t.me.preview} />
          <div className="chips">
            {parts.map((part) => <button key={part} aria-pressed={on[part]} onClick={() => setOn({ ...on, [part]: !on[part] })}>{t.me.parts[part]}</button>)}
          </div>
          {shares && <button className="primary" onClick={() => void navigator.share({ files: [image.file] }).catch(() => undefined)}>{t.me.share}</button>}
          <a className={shares ? "wide" : "primary"} href={image.url} download="coach.png">{t.me.save}</a>
          <p className="note">{t.me.share_note}</p>
        </>
      )}
    </>
  );
}
