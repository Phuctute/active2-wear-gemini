import assert from 'node:assert/strict'
import {
  sanitizeModelId,
  modelBadgeLabel,
  stripMarkdownForWatch,
  extractInteractionText,
  formatConversation
} from '../utils/gemini.js'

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

console.log('gemini.test.mjs passed')
