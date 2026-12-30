// Minimal deterministic ZIP writer (store method, no compression).
// Determinism matters: the same bundle must produce the same bytes wherever
// it is exported from. Timestamps are fixed at the ZIP epoch (1980-01-01).

declare const TextEncoder: new () => { encode(input: string): Uint8Array }

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = (CRC_TABLE[(crc ^ data[i]!) & 0xff] ?? 0) ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

const DOS_TIME = 0
const DOS_DATE = (0 << 9) | (1 << 5) | 1 // 1980-01-01
const UTF8_FLAG = 0x0800

export function zipStore(files: Record<string, string | Uint8Array>): Uint8Array {
  const encoder = new TextEncoder()
  const names = Object.keys(files).sort()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0

  for (const name of names) {
    const nameBytes = encoder.encode(name)
    const raw = files[name]!
    const data = typeof raw === 'string' ? encoder.encode(raw) : raw
    const crc = crc32(data)

    const local = new Uint8Array(30)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true) // version needed
    lv.setUint16(6, UTF8_FLAG, true)
    lv.setUint16(8, 0, true) // store
    lv.setUint16(10, DOS_TIME, true)
    lv.setUint16(12, DOS_DATE, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    chunks.push(local, nameBytes, data)

    const dir = new Uint8Array(46)
    const dv = new DataView(dir.buffer)
    dv.setUint32(0, 0x02014b50, true)
    dv.setUint16(4, 20, true) // made by
    dv.setUint16(6, 20, true) // needed
    dv.setUint16(8, UTF8_FLAG, true)
    dv.setUint16(10, 0, true)
    dv.setUint16(12, DOS_TIME, true)
    dv.setUint16(14, DOS_DATE, true)
    dv.setUint32(16, crc, true)
    dv.setUint32(20, data.length, true)
    dv.setUint32(24, data.length, true)
    dv.setUint16(28, nameBytes.length, true)
    dv.setUint32(42, offset, true) // local header offset
    central.push(dir, nameBytes)

    offset += local.length + nameBytes.length + data.length
  }

  const centralStart = offset
  let centralSize = 0
  for (const c of central) { chunks.push(c); centralSize += c.length }

  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, names.length, true)
  ev.setUint16(10, names.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, centralStart, true)
  chunks.push(end)

  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0))
  let pos = 0
  for (const c of chunks) { out.set(c, pos); pos += c.length }
  return out
}

export function zipPersonaBundle(files: Record<string, string>): Uint8Array {
  return zipStore(files)
}
