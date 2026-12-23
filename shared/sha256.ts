// Browsers offer their own SHA-256 only on a secure page. A server at home is
// often reached without HTTPS.
const k = new Uint32Array(64),
  start = new Uint32Array(8);
{
  // The first 32 bits of the fractional parts of the roots of primes.
  const bits = (x: number) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) prime = false;
    if (!prime) continue;
    if (n < 8) start[n] = bits(Math.sqrt(p));
    k[n++] = bits(Math.cbrt(p));
  }
}
/** The SHA-256 checksum as lowercase hexadecimal digits. */
export function sha256(data: Uint8Array) {
  // One bit, zeros, and the length in bits, to a multiple of 64 bytes.
  const whole = data.length - (data.length % 64);
  const rest = data.length - whole;
  const tail = new Uint8Array(rest < 56 ? 64 : 128);
  tail.set(data.subarray(whole));
  tail[rest] = 128;
  const end = new DataView(tail.buffer);
  end.setUint32(tail.length - 8, Math.floor(data.length / 2 ** 29));
  end.setUint32(tail.length - 4, (data.length * 8) >>> 0);
  const h = start.slice(),
    w = new Uint32Array(64);
  const add = (view: DataView, size: number) => {
    for (let at = 0; at < size; at += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15],
          b = w[i - 2];
        const s0 =
          ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
        const s1 =
          ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
      }
      let [a, b, c, d, e, f, g, last] = h;
      for (let i = 0; i < 64; i++) {
        const s1 =
          ((e >>> 6) | (e << 26)) ^
          ((e >>> 11) | (e << 21)) ^
          ((e >>> 25) | (e << 7));
        const one = (last + s1 + ((e & f) ^ (~e & g)) + k[i] + w[i]) | 0;
        const s0 =
          ((a >>> 2) | (a << 30)) ^
          ((a >>> 13) | (a << 19)) ^
          ((a >>> 22) | (a << 10));
        const two = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        last = g;
        g = f;
        f = e;
        e = (d + one) | 0;
        d = c;
        c = b;
        b = a;
        a = (one + two) | 0;
      }
      h[0] += a;
      h[1] += b;
      h[2] += c;
      h[3] += d;
      h[4] += e;
      h[5] += f;
      h[6] += g;
      h[7] += last;
    }
  };
  add(new DataView(data.buffer, data.byteOffset, whole), whole);
  add(end, tail.length);
  return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}
