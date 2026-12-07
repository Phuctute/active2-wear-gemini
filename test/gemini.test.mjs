import assert from 'node:assert/strict'
import {
  sanitizeModelId,
  modelBadgeLabel,
  stripMarkdownForWatch,
  extractInteractionText,
  formatConversation
} from '../utils/gemini.js'
import {
  bytesToBase64,
  base64ToBytes,
  oggCrc32,
  opusPacketSamples48k,
  zeppOpusToOggOpus
} from '../utils/ogg-opus.js'

assert.equal(sanitizeModelId('gemini-2.5-flash'), 'gemini-4-hydrogen')
assert.equal(sanitizeModelId('gemini-4-neon'), 'gemini-4-neon')
assert.equal(modelBadgeLabel('gemini-3.5-flash-lite'), 'Lite')

assert.equal(
  stripMarkdownForWatch('## Tiêu đề\n- **Ý 1**: dùng `npm`'),
  'Tiêu đề\n• Ý 1: dùng npm'
)

const sampleSteps = {
  id: 'int_123',
  steps: [
    { type: 'user_input', content: [{ type: 'text', text: 'Hi' }] },
    { type: 'thought', summary: 'thinking...' },
    { type: 'model_output', content: [{ type: 'text', text: '**Xin chào** anh!' }] }
  ]
}
assert.equal(extractInteractionText(sampleSteps), 'Xin chào anh!')

const sampleOutputs = {
  id: 'int_456',
  outputs: [{ type: 'model_output', content: [{ type: 'text', text: 'Kết quả `ok`' }] }]
}
assert.equal(extractInteractionText(sampleOutputs), 'Kết quả ok')

const chat = formatConversation([{ role: 'user', text: '2+2?' }, { role: 'model', text: '4' }])
assert.ok(chat.includes('Bạn: 2+2?') && chat.includes('Gemini: 4'))

// Base64 round-trip & RFC 7845 Ogg Opus repacking check
const sampleRaw = new Uint8Array([0, 1, 2, 127, 128, 255])
assert.deepEqual(base64ToBytes(bytesToBase64(sampleRaw)), sampleRaw)
assert.equal(opusPacketSamples48k(new Uint8Array([0x48, 0x01])), 960) // SILK WB 20ms, 1 frame

// Construct synthetic Zepp Opus chunk: [uint32BE len=4][4B meta][TOC=0x48 + 3 bytes]
const fakeZepp = new Uint8Array([0, 0, 0, 4, 0, 0, 0, 0, 0x48, 0x11, 0x22, 0x33])
const ogg = zeppOpusToOggOpus(fakeZepp, 16000)
assert.equal(String.fromCharCode(...ogg.slice(0, 4)), 'OggS')
assert.equal(ogg[5], 0x02) // BOS flag on page 0
assert.equal(String.fromCharCode(...ogg.slice(28, 36)), 'OpusHead')

// Verify page 0 Ogg CRC-32 matches computed CRC with zeroed CRC field
const page0Lacing = ogg[26]
const page0Len = 27 + page0Lacing + 19
const page0Copy = ogg.slice(0, page0Len)
const storedCrc =
  (page0Copy[22] | (page0Copy[23] << 8) | (page0Copy[24] << 16) | (page0Copy[25] << 24)) >>> 0
page0Copy[22] = page0Copy[23] = page0Copy[24] = page0Copy[25] = 0
assert.equal(oggCrc32(page0Copy), storedCrc)

// Verify circular screen corner bounds for 466x466 bottom dual buttons & chips
const boxes = [
  [82, 318, 92, 36],
  [180, 318, 106, 36],
  [292, 318, 92, 36],
  [104, 362, 106, 50],
  [220, 362, 142, 50]
]
for (const [x, y, w, h] of boxes) {
  for (const [cx, cy] of [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h]
  ]) {
    const r = Math.hypot(cx - 233, cy - 233)
    assert.ok(r <= 223, `Corner (${cx},${cy}) radius ${r.toFixed(1)} exceeds 223px`)
  }
}

console.log('gemini.test.mjs passed')
