import { useEffect, useRef } from "react";
import type { BodyShape } from "../../server/data/schemas.ts";
import type { Body, Profile } from "../../server/progress/profile.ts";

/** The fat of the belly, then the lean core of each part. */
interface Parts {
  belly: number;
  shoulders: number;
  chest: number;
  waist: number;
  hips: number;
  neck: number;
  arms: number;
  thighs: number;
  calves: number;
}
export interface Shape {
  weight: number;
  /** Percent. */
  fat: number;
  /** Centimetres. */
  height: number;
  sex: "female" | "male";
  /** Lean mass next to the median of the same sex. */
  lean: number;
  /** How much bigger or smaller each part is than the figures alone would give. */
  parts: Parts;
}

const VERTEX = "attribute vec2 a; varying vec2 uv; void main() { uv = a; gl_Position = vec4(a, 0., 1.); }";

/**
 * A smooth mannequin, one unit tall. Each part has a lean core and, around it, a layer of fat as thick as the body has it
 * there. Both surfaces are followed along each line of sight.
 */
const FRAGMENT = `
precision highp float;
varying vec2 uv;
uniform vec4 shape; // lean limbs, lean trunk, mean thickness of fat, fat of the belly
uniform vec4 build; // shoulders, chest, waist, hips
uniform vec4 limbs; // neck, arms, thighs, calves
uniform float female, angle, pixel;

float ellipsoid(vec3 p, vec3 r) { float k = length(p / r); return k * (k - 1.) / max(length(p / (r * r)), 1e-4); }
float limb(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float blend(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
vec2 join(vec2 d, float part, float fat, float k) { return vec2(blend(d.x, part - fat * shape.z, k), blend(d.y, part, k)); }

vec2 body(vec3 p) {
  p.x = abs(p.x);
  float l = shape.x * limbs.y, m = shape.x * limbs.z, q = shape.x * limbs.w, t = shape.y, s = mix(.113, .097, female) * mix(1., t, .6) * build.x, g = mix(.074, .086, female) * build.w;
  vec2 d = vec2(ellipsoid(p - vec3(0., .945, -.002), vec3(.041, .05, .05)));
  d = join(d, ellipsoid(p - vec3(0., .907, .014), vec3(.029, .034, .034)), 0., .03);
  d = join(d, limb(p, vec3(0., .938, .046), vec3(0., .921, .054), .0045, .0065), 0., .012);
  d = join(d, ellipsoid(p - vec3(.042, .932, -.002), vec3(.005, .014, .009)), 0., .006);
  d.x -= .3 * shape.z;
  d = join(d, limb(p, vec3(0., .8, -.008), vec3(0., .885, 0.), .031 * t * limbs.x, .027 * t * limbs.x), .7, .03);
  d = join(d, ellipsoid(p - vec3(0., .735, 0.), vec3(mix(.094, .082, female), .105, .056) * vec3(t * build.y, 1., t * build.y)), 1., .05);
  d = join(d, ellipsoid(p - vec3(.043, .758, .036 * t * build.y), vec3(.042, .03, .021) * t), mix(.8, 1.3, female), .022);
  d = join(d, ellipsoid(p - vec3(0., .795, -.006), vec3(s, .034 * t, .036 * t)), .7, .05);
  d = join(d, ellipsoid(p - vec3(0., .625, .002), vec3(mix(.071, .063, female) * t * build.z, .1, .05 * t * build.z)), shape.w, .05);
  d = join(d, ellipsoid(p - vec3(0., .525, -.004), vec3(g * t, .066, .052 * t)), mix(1.3, 2., female), .06);
  d = join(d, ellipsoid(p - vec3(.042, .505, -.03), vec3(.042, .048, .036) * m), 1.4, .04);
  d = join(d, ellipsoid(p - vec3(s, .79, -.004), vec3(.031, .038, .033) * l), .7, .04);
  vec3 elbow = vec3(s + .026, .63, -.008), wrist = vec3(s + .04, .485, .012);
  d = join(d, limb(p, vec3(s + .006, .785, -.004), elbow, .026 * l, .02 * l), .8, .025);
  d = join(d, ellipsoid(p - vec3(s + .015, .71, .002), vec3(.025, .05, .029) * l), .8, .03);
  d = join(d, limb(p, elbow, wrist, .021 * l, .0135), .5, .02);
  d = join(d, ellipsoid(p - vec3(s + .043, .445, .018), vec3(.011, .038, .02)), .1, .02);
  d = join(d, limb(p, vec3(.046, .485, 0.), vec3(.05, .285, .004), .049 * m, .03 * mix(1., m, .5)), mix(1.1, 1.5, female), .05);
  d = join(d, limb(p, vec3(.05, .285, .002), vec3(.052, .045, -.006), .029 * q, .0175), .6, .03);
  d = join(d, ellipsoid(p - vec3(.052, .205, -.012), vec3(.03, .062, .032) * q), .6, .03);
  d = join(d, ellipsoid(p - vec3(.057, .016, .022), vec3(.022, .017, .055)), .1, .025);
  return d;
}
float forearm(vec3 p) {
  float s = mix(.113, .097, female) * mix(1., shape.y, .6) * build.x, l = shape.x * limbs.y;
  vec3 wrist = vec3(s + .04, .485, .012);
  return min(limb(p, vec3(s + .026, .63, -.008), wrist, .021 * l, .0135) - .5 * shape.z, ellipsoid(p - vec3(s + .043, .445, .018), vec3(.011, .038, .02)));
}
vec3 facing(vec3 p, bool core) {
  vec2 e = vec2(.0015, 0.);
  vec2 x = body(p + e.xyy) - body(p - e.xyy), y = body(p + e.yxy) - body(p - e.yxy), z = body(p + e.yyx) - body(p - e.yyx);
  return normalize(core ? vec3(x.y, y.y, z.y) : vec3(x.x, y.x, z.x));
}
void main() {
  float c = cos(angle), s = sin(angle);
  vec3 side = vec3(c, 0., s), ahead = vec3(s, 0., -c);
  vec3 from = side * uv.x * .235 + vec3(0., .5 + uv.y * .52, 0.) - ahead * .4;
  float t = 0., nearest = 1.; bool hit = false;
  for (int i = 0; i < 72; i++) {
    float d = body(from + ahead * t).x;
    nearest = min(nearest, d);
    if (d < .0006) { hit = true; break; }
    t += d * .85;
    if (t > .8) break;
  }
  float edge = hit ? 1. : clamp(1. - nearest / pixel, 0., 1.);
  if (edge == 0.) { gl_FragColor = vec4(0.); return; }
  vec3 p = from + ahead * t, light = normalize(side * -.5 + vec3(0., .75, 0.) - ahead * .75);
  if (!hit) { gl_FragColor = vec4(vec3(1., .8, .58) * .55, 1.) * edge; return; }
  vec3 n = facing(p, false);
  float flat_ = max(dot(n, -ahead), 0.), depth = 0.;
  bool core = false;
  for (int i = 0; i < 32; i++) {
    float d = body(p + ahead * depth).y;
    if (d < .0008) { core = true; break; }
    depth += d * .9;
    if (depth > .15) break;
  }
  vec3 fat = vec3(1., .8, .56) * (.34 + .72 * max(dot(n, light), 0.)) + .22 * pow(max(dot(reflect(ahead, n), light), 0.), 24.);
  vec3 lean = vec3(.3, .06, .04);
  if (core) {
    vec3 m = facing(p + ahead * depth, true);
    lean = vec3(.95, .27, .15) * (.3 + .85 * max(dot(m, light), 0.)) + .12 * pow(max(dot(m, light), 0.), 18.);
  }
  float veil = clamp(1. - exp(-depth * 80.), .1, .94);
  vec3 color = mix(lean, fat, max(veil, pow(1. - flat_, 2.5)));
  float shorts = smoothstep(.0, .004, .545 - p.y) * smoothstep(.0, .004, p.y - .4) * smoothstep(.007, .01, forearm(vec3(abs(p.x), p.yz)));
  color = mix(color, vec3(.2, .21, .25) * (.4 + .9 * max(dot(n, light), 0.)) + .1 * pow(1. - flat_, 3.), shorts);
  gl_FragColor = vec4(color, 1.);
}`;

/** Kilos of fat, spread over the skin of someone of this height, in units of height. */
const fatLayer = ({ weight, fat, height }: Pick<Shape, "weight" | "fat" | "height">) => 0.00104 * ((weight * fat) / 100 / (height / 100) ** 2);
const BELLY = 2.6;
const trunk = (lean: number) => Math.sqrt(lean) ** 1.1;

/** What someone who took no tape most likely looks like. */
export const USUAL: Parts = { belly: 1, shoulders: 0.94, chest: 1, waist: 1, hips: 1, neck: 0.72, arms: 0.72, thighs: 1, calves: 0.8 };
const between = (low: number, x: number, high: number) => Math.min(high, Math.max(low, x));

/**
 * The parts that give the drawing the girths of a tape, and otherwise what photos show. Each girth of the drawing, in
 * units of height, is close to a sum: so much for the lean core of the part, so much for its fat and its neighbours.
 */
function partsOf(girths: Body["girths"], build: BodyShape, { weight, fat, height, lean }: Omit<Shape, "parts" | "sex">, female: 0 | 1): Parts {
  const [t, layer] = [trunk(lean), fatLayer({ weight, fat, height })];
  const l = t ** 1.2;
  const either = (male: number, other: number) => (female ? other : male);
  const part = (girth: number | undefined, core: number, rest: number, otherwise: number) => (girth === undefined ? otherwise : between(0.35, (girth / height - rest) / core, 1.5));
  const arms = part(girths.arm, 0.16 * l, 5.06 * layer + 0.047, USUAL.arms * (build.arms ?? 1));
  const thighs = part(girths.thigh, 0.193 * l, 6.04 * either(1.1, 1.5) * layer + 0.057, USUAL.thighs * (build.legs ?? 1));
  const chest = part(girths.chest, 0.37 * t, 7.85 * layer + either(0.137, 0.11), USUAL.chest * (build.chest ?? 1));
  // The belly takes the fat first. What it cannot explain is the build.
  const [core, around] = [3.715 * either(0.071, 0.063) * t, 0.037 * t * chest + 0.107];
  const belly = girths.waist === undefined ? (build.belly ?? 1) ** 2 : between(0.35, (girths.waist / height - around - core) / (5.97 * BELLY * layer), 1.8);
  return {
    belly, arms, thighs, chest,
    waist: part(girths.waist, core, around + 5.97 * BELLY * layer * belly, USUAL.waist),
    shoulders: part(girths.shoulders, 3.403 * either(0.113, 0.097) * (0.4 + 0.6 * t), 0.124 * l * arms + 0.087 * t * chest + 5.93 * layer + 0.103, USUAL.shoulders * (build.shoulders ?? 1)),
    hips: part(girths.hips, 1.357 * either(0.074, 0.086) * t, 0.1 * l * thighs + 0.121 * t + 6.23 * either(1.3, 2) * layer + 0.172, USUAL.hips * (build.hips ?? 1)),
    neck: part(girths.neck, 0.109 * t, 0.08 * t + 7.21 * layer + 0.021, USUAL.neck),
    calves: part(girths.calf, 0.166 * l, 3.83 * layer + 0.062, USUAL.calves * (build.legs ?? 1)),
  };
}

/** The body of today, the way it is drawn. */
export function shapeOf(body: Body, person: Profile["person"]): Shape {
  const now = { weight: body.weight, fat: body.fat, height: person.height!, lean: body.lean_index / body.lean_median };
  return { ...now, sex: person.sex!, parts: partsOf(body.girths, person.shape ?? {}, now, person.sex === "female" ? 1 : 0) };
}

type Values = number[];
const values = (s: Shape): Values => [
  trunk(s.lean) ** 1.2, trunk(s.lean), fatLayer(s), BELLY * s.parts.belly, s.sex === "female" ? 1 : 0,
  ...(["shoulders", "chest", "waist", "hips", "neck", "arms", "thighs", "calves"] as const).map((part) => s.parts[part]),
];

type Size = [width: number, height: number];
function painter(canvas: HTMLCanvasElement): ((v: Values, angle: number, size?: Size) => void) | null {
  const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: true });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const [shape, build, limbs, female, turn, pixel] = [at("shape"), at("build"), at("limbs"), at("female"), at("angle"), at("pixel")];
  return (v, angle, size) => {
    const scale = Math.min(2, devicePixelRatio);
    const [width, height] = size ?? [Math.round(canvas.clientWidth * scale), Math.round(canvas.clientHeight * scale)];
    if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height];
    gl.viewport(0, 0, width, height);
    gl.uniform4fv(shape, v.slice(0, 4));
    gl.uniform1f(female, v[4]!);
    gl.uniform4fv(build, v.slice(5, 9));
    gl.uniform4fv(limbs, v.slice(9, 13));
    gl.uniform1f(turn, angle);
    gl.uniform1f(pixel, 1.04 / height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

const RESTING = 0.45;

/** Still, for an image. To be copied right away: the browser clears it afterwards. */
export function portrait(shape: Shape, height: number, angle = RESTING): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  const paint = painter(canvas);
  paint?.(values(shape), angle, [Math.round(height * 0.45), height]);
  return paint && canvas;
}

const ease = (x: number) => 1 - (1 - x) ** 3;

/** Turns under the finger, and is only drawn when something moves. */
export function Silhouette({ shape, label }: { shape: Shape; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<{ paint: ReturnType<typeof painter>; now: Values; angle: number; frame: number }>(undefined);
  const wanted = JSON.stringify(values(shape));

  const go = (next: Values, angle: number, duration: number) => {
    const s = scene.current!;
    cancelAnimationFrame(s.frame);
    const [from, turned, start] = [s.now, s.angle, performance.now()];
    const step = (time: number) => {
      const x = duration ? ease(Math.min(1, Math.max(0, (time - start) / duration))) : 1;
      s.now = from.map((v, i) => v + (next[i]! - v) * x);
      s.angle = turned + (angle - turned) * x;
      s.paint?.(s.now, s.angle);
      if (x < 1) s.frame = requestAnimationFrame(step);
    };
    s.frame = requestAnimationFrame(step);
  };

  useEffect(() => {
    const next = JSON.parse(wanted) as Values;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (scene.current) go(next, scene.current.angle, still ? 0 : 600);
    else {
      scene.current = { paint: painter(canvas.current!), now: next, angle: still ? RESTING : -0.8, frame: 0 };
      if (!scene.current.paint) canvas.current!.hidden = true;
      go(next, RESTING, still ? 0 : 1400);
    }
  }, [wanted]);
  useEffect(() => {
    const redraw = new ResizeObserver(() => scene.current && scene.current.paint?.(scene.current.now, scene.current.angle));
    redraw.observe(canvas.current!);
    return () => redraw.disconnect();
  }, []);

  return (
    <canvas
      ref={canvas} className="silhouette" role="img" aria-label={label} tabIndex={0}
      onKeyDown={(e) => {
        const way = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
        if (way && scene.current) go(JSON.parse(wanted), scene.current.angle + way * 0.4, 200);
      }}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        const s = scene.current;
        if (s && e.currentTarget.hasPointerCapture(e.pointerId)) go(JSON.parse(wanted), s.angle - e.movementX * 0.012, 0);
      }}
    />
  );
}
