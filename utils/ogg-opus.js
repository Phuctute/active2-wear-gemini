const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_LOOKUP = new Int16Array(256).fill(-1)
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i
}

// RFC 3533 Ogg CRC-32 (polynomial 0x04c11db7, MSB-first, unreflected, init 0)
const OGG_CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let r = i << 24
  for (let b = 0; b < 8; b++) {
    r = r & 0x80000000 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0
  }
  OGG_CRC_TABLE[i] = r >>> 0
}

export function oggCrc32(bytes) {
  let crc = 0
  for (let i = 0; i < bytes.length; i++) {
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0
  }
  return crc >>> 0
}

export function bytesToBase64(bytes) {
  const len = bytes.length
  let out = ''
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]
    const hasB1 = i + 1 < len
    const hasB2 = i + 2 < len
    const b1 = hasB1 ? bytes[i + 1] : 0
    const b2 = hasB2 ? bytes[i + 2] : 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out +=
      B64_CHARS[(triple >>> 18) & 0x3f] +
      B64_CHARS[(triple >>> 12) & 0x3f] +
      (hasB1 ? B64_CHARS[(triple >>> 6) & 0x3f] : '=') +
      (hasB2 ? B64_CHARS[triple & 0x3f] : '=')
  }
  return out
}

export function base64ToBytes(b64) {
  const clean = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '')
  const len = clean.length
  if (!len || len % 4 !== 0) return new Uint8Array(0)
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  const out = new Uint8Array((len / 4) * 3 - pad)
  let o = 0
  for (let i = 0; i < len; i += 4) {
    const c0 = B64_LOOKUP[clean.charCodeAt(i)]
    const c1 = B64_LOOKUP[clean.charCodeAt(i + 1)]
    const c2 = clean[i + 2] === '=' ? 0 : B64_LOOKUP[clean.charCodeAt(i + 2)]
    const c3 = clean[i + 3] === '=' ? 0 : B64_LOOKUP[clean.charCodeAt(i + 3)]
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return new Uint8Array(0)
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3
    out[o++] = (triple >>> 16) & 0xff
    if (clean[i + 2] !== '=') out[o++] = (triple >>> 8) & 0xff
    if (clean[i + 3] !== '=') out[o++] = triple & 0xff
  }
  return out
}

export function opusPacketSamples48k(pkt) {
  if (!pkt || pkt.length < 1) return 960
  const toc = pkt[0]
  const config = (toc >> 3) & 0x1f
  let frameSize = 960
  if (config < 12) {
    frameSize = [480, 960, 1920, 2880][config & 3]
  } else if (config < 16) {
    frameSize = [480, 960][config & 1]
  } else {
    frameSize = [120, 240, 480, 960][config & 3]
  }
  const c = toc & 0x03
  const frames = c === 0 ? 1 : c < 3 ? 2 : pkt.length >= 2 ? pkt[1] & 0x3f || 1 : 1
  return frames * frameSize
}

export function parseZeppOpusPackets(bytes) {
  const packets = []
  let pos = 0
  while (pos + 8 <= bytes.length) {
    const len =
      ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0
    if (len === 0 || len > 4096 || pos + 8 + len > bytes.length) {
      break
    }
    packets.push(bytes.subarray(pos + 8, pos + 8 + len))
    pos += 8 + len
  }
  return packets
}

function writeU16LE(buf, off, v) {
  buf[off] = v & 0xff
  buf[off + 1] = (v >>> 8) & 0xff
}

function writeU32LE(buf, off, v) {
  buf[off] = v & 0xff
  buf[off + 1] = (v >>> 8) & 0xff
  buf[off + 2] = (v >>> 16) & 0xff
  buf[off + 3] = (v >>> 24) & 0xff
}

function makeOggPage(packets, { headerType = 0, granulePos = 0, serial = 0x57474d49, seq = 0 }) {
  const lacing = []
  let payloadLen = 0
  for (let i = 0; i < packets.length; i++) {
    let rem = packets[i].length
    payloadLen += rem
    while (rem >= 255) {
      lacing.push(255)
      rem -= 255
    }
    lacing.push(rem)
  }

  const page = new Uint8Array(27 + lacing.length + payloadLen)
  page[0] = 0x4f // O
  page[1] = 0x67 // g
  page[2] = 0x67 // g
  page[3] = 0x53 // S
  page[4] = 0
  page[5] = headerType & 0xff
  const lo = granulePos >>> 0
  const hi = Math.floor(granulePos / 4294967296) >>> 0
  writeU32LE(page, 6, lo)
  writeU32LE(page, 10, hi)
  writeU32LE(page, 14, serial >>> 0)
  writeU32LE(page, 18, seq >>> 0)
  // CRC field 22..25 stays 0 before calculation
  page[26] = lacing.length & 0xff
  for (let i = 0; i < lacing.length; i++) {
    page[27 + i] = lacing[i]
  }
  let bodyOff = 27 + lacing.length
  for (let i = 0; i < packets.length; i++) {
    page.set(packets[i], bodyOff)
    bodyOff += packets[i].length
  }
  writeU32LE(page, 22, oggCrc32(page))
  return page
}

function concatUint8Arrays(chunks) {
  let total = 0
  for (let i = 0; i < chunks.length; i++) total += chunks[i].length
  const out = new Uint8Array(total)
  let off = 0
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], off)
    off += chunks[i].length
  }
  return out
}

export function zeppOpusToOggOpus(bytes, inputSampleRate = 16000) {
  if (!bytes || bytes.length < 8) {
    throw new Error('Ghi âm quá ngắn hoặc trống.')
  }
  // If firmware already emitted standard Ogg container, keep as-is
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return bytes
  }

  const packets = parseZeppOpusPackets(bytes)
  if (!packets.length) {
    throw new Error('Không đọc được dữ liệu âm thanh Opus từ đồng hồ.')
  }

  const serial = 0x57474d49
  const pages = []

  // RFC 7845 OpusHead (19 bytes, mono, pre-skip 312)
  const head = new Uint8Array(19)
  head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0)
  head[8] = 1
  head[9] = 1
  writeU16LE(head, 10, 312)
  writeU32LE(head, 12, inputSampleRate)
  pages.push(makeOggPage([head], { headerType: 0x02, granulePos: 0, serial, seq: 0 }))

  // RFC 7845 OpusTags ("WearGemini")
  const tags = new Uint8Array(26)
  tags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0)
  writeU32LE(tags, 8, 10)
  tags.set([0x57, 0x65, 0x61, 0x72, 0x47, 0x65, 0x6d, 0x69, 0x6e, 0x69], 12)
  writeU32LE(tags, 22, 0)
  pages.push(makeOggPage([tags], { headerType: 0x00, granulePos: 0, serial, seq: 1 }))

  let seq = 2
  let granule = 0
  let batch = []
  let segCount = 0

  for (let i = 0; i < packets.length; i++) {
    const pkt = packets[i]
    const neededSegs = Math.floor(pkt.length / 255) + 1
    if (batch.length > 0 && (segCount + neededSegs > 250 || batch.length >= 25)) {
      pages.push(makeOggPage(batch, { headerType: 0x00, granulePos: granule, serial, seq: seq++ }))
      batch = []
      segCount = 0
    }
    batch.push(pkt)
    segCount += neededSegs
    granule += opusPacketSamples48k(pkt)
  }

  if (batch.length > 0) {
    pages.push(
      makeOggPage(batch, { headerType: 0x04, granulePos: granule + 312, serial, seq: seq++ })
    )
  }

  return concatUint8Arrays(pages)
}
