export const CURRENT_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-4-neon'
]

export const DEFAULT_MODEL = 'gemini-4-hydrogen'

export function sanitizeModelId(id) {
  return CURRENT_MODELS.includes(id) ? id : DEFAULT_MODEL
}

export function modelBadgeLabel(id) {
  if (id === 'gemini-3.5-flash-lite') return 'Lite'
  if (id === 'gemini-4-neon') return 'N4'
  return 'H4'
}

export function stripMarkdownForWatch(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function extractInteractionText(payload) {
  if (!payload || typeof payload !== 'object') return ''

  const collectFromParts = (parts) => {
    if (!Array.isArray(parts)) return ''
    return parts
      .filter((p) => p && (p.type === 'text' || (!p.type && typeof p.text === 'string')) && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
  }

  // Primary Interactions API response: steps[] with model_output
  if (Array.isArray(payload.steps) && payload.steps.length > 0) {
    const outChunks = []
    for (let i = payload.steps.length - 1; i >= 0; i--) {
      const step = payload.steps[i]
      if (step && (step.type === 'model_output' || step.type === 'model')) {
        const t = collectFromParts(step.content)
        if (t) outChunks.unshift(t)
      } else if (outChunks.length > 0) {
        break
      }
    }
    if (outChunks.length > 0) return stripMarkdownForWatch(outChunks.join('\n'))
  }

  // Fallback for outputs / output arrays
  const list = Array.isArray(payload.outputs)
    ? payload.outputs
    : Array.isArray(payload.output)
    ? payload.output
    : null
  if (list) {
    const texts = []
    for (const item of list) {
      if (item && item.type === 'text' && typeof item.text === 'string') {
        texts.push(item.text)
      } else if (item && Array.isArray(item.content)) {
        const t = collectFromParts(item.content)
        if (t) texts.push(t)
      }
    }
    if (texts.length > 0) return stripMarkdownForWatch(texts.join('\n'))
  }

  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return stripMarkdownForWatch(payload.output_text)
  }

  return ''
}

export function formatConversation(history, thinkingPrompt = '') {
  const turns = Array.isArray(history) ? history.slice(-8) : []
  const blocks = []
  for (const item of turns) {
    if (!item || !item.text) continue
    const prefix = item.role === 'user' ? 'Bạn' : 'Gemini'
    blocks.push(`${prefix}: ${item.text}`)
  }
  if (thinkingPrompt) {
    blocks.push(`Gemini: Đang suy nghĩ...`)
  }
  if (blocks.length === 0) {
    return 'Chào anh!\n\nBấm nút bên dưới để nói hoặc gõ câu hỏi bất kỳ cho Gemini 4.\n\n(Nhớ dán API Key trong Zepp App → Cài đặt WearGemini).'
  }
  return blocks.join('\n\n')
}
