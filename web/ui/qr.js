/** A small QR encoder: byte mode, error correction L, versions 1 to 5 (up to 106 bytes). Enough for a pairing link. */
const DATA = [19, 34, 55, 80, 108]
const CHECK = [7, 10, 15, 20, 26]

const EXP = [],
  LOG = []
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x
  LOG[x] = i
  x = (x << 1) ^ (x & 128 ? 0x11d : 0)
}
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0)

function checkWords(data, n) {
  let gen = [1]
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0)
    gen.forEach((g, j) => {
      next[j] ^= g
      next[j + 1] ^= mul(g, EXP[i])
    })
    gen = next
  }
  const rest = [...data, ...new Array(n).fill(0)]
  for (let i = 0; i < data.length; i++) {
    const f = rest[i]
    if (f) gen.forEach((g, j) => (rest[i + j] ^= mul(g, f)))
  }
  return rest.slice(data.length)
}

const MASKS = [
  (r, c) => (r + c) % 2,
  (r) => r % 2,
  (r, c) => c % 3,
  (r, c) => (r + c) % 3,
  (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2,
  (r, c) => ((r * c) % 2) + ((r * c) % 3),
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2,
]

function penalty(m) {
  const n = m.length
  let score = 0,
    dark = 0
  for (const at of [(i, j) => m[i][j], (i, j) => m[j][i]])
    for (let i = 0; i < n; i++) {
      let run = 1,
        bits = ''
      for (let j = 0; j < n; j++) {
        bits += at(i, j)
        if (j && at(i, j) === at(i, j - 1)) run++
        else run = 1
        if (run === 5) score += 3
        else if (run > 5) score++
      }
      for (let k = 0; k + 11 <= n; k++) if (['10111010000', '00001011101'].includes(bits.slice(k, k + 11))) score += 40
    }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      dark += m[i][j]
      if (i && j && m[i][j] === m[i - 1][j] && m[i][j] === m[i][j - 1] && m[i][j] === m[i - 1][j - 1]) score += 3
    }
  return score + Math.floor(Math.abs((dark * 20) / (n * n) - 10)) * 10
}

/** Returns rows of 0 and 1, or null when the text is too long. */
export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)]
  const v = DATA.findIndex((size) => bytes.length + 2 <= size)
  if (v < 0) return null
  const bits = [4, 4, bytes.length, 8, ...bytes.flatMap((b) => [b, 8])]
  let stream = ''
  for (let i = 0; i < bits.length; i += 2) stream += bits[i].toString(2).padStart(bits[i + 1], '0')
  stream += '0000'
  const data = stream.match(/.{8}/g).map((b) => parseInt(b, 2))
  for (let pad = 0xec; data.length < DATA[v]; pad ^= 0xec ^ 0x11) data.push(pad)
  const words = [...data, ...checkWords(data, CHECK[v])]

  const n = 21 + v * 4
  const base = Array.from({ length: n }, () => new Array(n).fill(null))
  const square = (r0, c0, size, on) => {
    for (let r = 0; r < size; r++)
      for (let c = 0; c < size; c++) if (base[r0 + r]?.[c0 + c] !== undefined) base[r0 + r][c0 + c] = on(r, c) ? 1 : 0
  }
  const ring = (r, c, mid) => Math.max(Math.abs(r - mid), Math.abs(c - mid))
  for (const [r, c] of [
    [-1, -1],
    [-1, n - 8],
    [n - 8, -1],
  ])
    square(r, c, 9, (y, x) => ring(y, x, 4) !== 2 && ring(y, x, 4) < 4)
  if (v) square(n - 9, n - 9, 5, (y, x) => ring(y, x, 2) !== 1)
  for (let i = 8; i < n - 8; i++) base[6][i] = base[i][6] = i % 2 ? 0 : 1
  const format = [[], []]
  for (let i = 0; i < 15; i++) {
    format[0].push(i < 6 ? [8, i] : i < 8 ? [8, i + 1] : i === 8 ? [7, 8] : [14 - i, 8])
    format[1].push(i < 7 ? [n - 1 - i, 8] : [8, n - 15 + i])
  }
  for (const [r, c] of format.flat()) base[r][c] = 0
  base[n - 8][8] = 1

  const free = []
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--
    for (let i = 0; i < n; i++)
      for (const c of [right, right - 1]) {
        const r = up ? n - 1 - i : i
        if (base[r][c] === null) free.push([r, c])
      }
  }
  let best = null
  MASKS.forEach((mask, k) => {
    const m = base.map((row) => [...row])
    free.forEach(([r, c], i) => (m[r][c] = ((words[i >> 3] >> (7 - (i % 8))) & 1 || 0) ^ (mask(r, c) ? 0 : 1)))
    let rest = (8 | k) << 10
    for (let i = 14; i >= 10; i--) if ((rest >> i) & 1) rest ^= 0x537 << (i - 10)
    const code = (((8 | k) << 10) | rest) ^ 0x5412
    for (const place of format) place.forEach(([r, c], i) => (m[r][c] = (code >> (14 - i)) & 1))
    const score = penalty(m)
    if (!best || score < best.score) best = { m, score }
  })
  return best.m
}
