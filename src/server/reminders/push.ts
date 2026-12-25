import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";

/** Where a browser listens, as it gives it. */
export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const CURVE = "prime256v1";
const RECORD = 4096;
const HOURS = 60 * 60;
const hkdf = (key: Uint8Array, salt: Uint8Array | string, info: Uint8Array | string, length: number) => Buffer.from(hkdfSync("sha256", key, salt, info, length));
const fresh = () => {
  const own = createECDH(CURVE);
  own.generateKeys();
  return own;
};
const url64 = (value: Uint8Array | string) => Buffer.from(value).toString("base64url");

/** The key that signs what is sent, worked out from the coach's own: nothing more to create or to keep. */
function signer(secret: string) {
  const ecdh = createECDH(CURVE);
  ecdh.setPrivateKey(hkdf(Buffer.from(secret), "coach", "web push", 32));
  return ecdh;
}
export const publicKey = (secret: string) => signer(secret).getPublicKey("base64url");

/** Encrypted for one browser (RFC 8291): the service that carries it cannot read it. */
export function encrypt(text: string, { p256dh, auth }: Subscription["keys"], salt: Buffer = randomBytes(16), own = fresh()): Buffer {
  const mine = own.getPublicKey();
  const theirs = Buffer.from(p256dh, "base64url");
  const key = hkdf(own.computeSecret(theirs), Buffer.from(auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, mine]), 32);
  const cipher = createCipheriv("aes-128-gcm", hkdf(key, salt, "Content-Encoding: aes128gcm\0", 16), hkdf(key, salt, "Content-Encoding: nonce\0", 12));
  const size = Buffer.alloc(5);
  size.writeUInt32BE(RECORD);
  size[4] = mine.length;
  return Buffer.concat([salt, size, mine, cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

/** Says who sends it (RFC 8292). */
function authorization(secret: string, endpoint: string, site: string, now: Date): string {
  const own = signer(secret);
  const point = own.getPublicKey();
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: own.getPrivateKey("base64url"), x: url64(point.subarray(1, 33)), y: url64(point.subarray(33)) } });
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 12 * HOURS, sub: site };
  const body = `${url64(JSON.stringify({ typ: "JWT", alg: "ES256" }))}.${url64(JSON.stringify(claims))}`;
  return `vapid t=${body}.${url64(sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }))}, k=${url64(point)}`;
}

/** False when that browser no longer listens. */
export async function push(to: Subscription, message: { title: string; body: string }, { secret, site, now, fetch }: { secret: string; site: string; now: Date; fetch: typeof globalThis.fetch }): Promise<boolean> {
  const response = await fetch(to.endpoint, {
    method: "POST",
    headers: { Authorization: authorization(secret, to.endpoint, site, now), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(24 * HOURS) },
    body: new Uint8Array(encrypt(JSON.stringify(message), to.keys)),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if ([401, 403, 404, 410].includes(response.status)) return false;
  if (!response.ok) throw new Error(`The notification service answered ${response.status}`);
  return true;
}
