import { BaseSideService } from '@zeppos/zml/base-side'
import {
  DEFAULT_MODEL,
  sanitizeModelId,
  extractInteractionText,
  stripMarkdownForWatch
} from '../utils/gemini'
import { base64ToBytes, bytesToBase64, zeppOpusToOggOpus } from '../utils/ogg-opus'

const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const SYSTEM_PROMPT =
  'Bạn là trợ lý AI Gemini trên đồng hồ thông minh Amazfit Active 2. Hãy trả lời bằng tiếng Việt súc tích, rõ ràng, đi thẳng vào trọng tâm (khoảng 40-120 từ trừ khi được hỏi chi tiết). Không dùng markdown phức tạp.'

function parseJsonBody(body) {
  if (typeof body === 'string') return JSON.parse(body)
  return body
}

AppSideService(
  BaseSideService({
    state: {
      history: [],
      lastInteractionId: '',
      busy: false,
      lastError: ''
    },

    onInit() {
      const saved = this.settings.getItem('chat_history_json')
      if (saved) {
        try {
          const parsed = JSON.parse(saved)
          if (Array.isArray(parsed)) this.state.history = parsed.slice(-10)
        } catch (e) {}
      }
      this.state.lastInteractionId = this.settings.getItem('last_interaction_id') || ''
      if (!this.settings.getItem('model_id')) {
        this.settings.setItem('model_id', DEFAULT_MODEL)
      }
    },

    getApiKey() {
      return String(this.settings.getItem('api_key') || '').trim()
    },

    getModelId() {
      return sanitizeModelId(String(this.settings.getItem('model_id') || DEFAULT_MODEL))
    },

    saveHistory() {
      this.state.history = this.state.history.slice(-10)
      this.settings.setItem('chat_history_json', JSON.stringify(this.state.history))
      this.settings.setItem('last_interaction_id', this.state.lastInteractionId || '')
      const lastModel = [...this.state.history].reverse().find((m) => m.role === 'model')
      if (lastModel) {
        this.settings.setItem('last_reply_preview', lastModel.text.slice(0, 500))
      }
    },

    pushWatchState() {
      this.call({
        method: 'CHAT_UPDATE',
        params: this.buildClientState()
      })
    },

    buildClientState() {
      return {
        history: this.state.history.slice(-8),
        busy: this.state.busy,
        modelId: this.getModelId(),
        hasKey: Boolean(this.getApiKey()),
        lastError: this.state.lastError
      }
    },

    async callInteractionsApi(apiKey, model, inputPayload, prevId) {
      const payload = {
        model,
        input: inputPayload,
        system_instruction: SYSTEM_PROMPT,
        store: true
      }
      if (prevId) {
        payload.previous_interaction_id = prevId
      }
      const res = await this.fetch({
        url: INTERACTIONS_URL,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'Api-Revision': '2026-05-20'
        },
        body: JSON.stringify(payload),
        timeout: 25000
      })
      const status = res.status || 200
      const data = parseJsonBody(res.body)
      return { status, data }
    },

    async askGemini(promptText, resetChat = false) {
      const cleaned = String(promptText || '').trim()
      if (!cleaned) return this.buildClientState()
      return this.runInteraction({
        userDisplayText: cleaned,
        apiInput: cleaned,
        resetChat
      })
    },

    async askGeminiAudio(rawOpusB64, resetChat = false) {
      const rawBytes = base64ToBytes(rawOpusB64)
      if (!rawBytes.length) {
        this.state.lastError = 'Không nhận được dữ liệu ghi âm.'
        this.saveHistory()
        this.pushWatchState()
        return this.buildClientState()
      }
      let oggB64 = ''
      try {
        const oggBytes = zeppOpusToOggOpus(rawBytes)
        oggB64 = bytesToBase64(oggBytes)
      } catch (err) {
        this.state.lastError = err.message || 'Lỗi giải mã ghi âm'
        this.saveHistory()
        this.pushWatchState()
        return this.buildClientState()
      }
      return this.runInteraction({
        userDisplayText: '[Tin nhắn thoại]',
        apiInput: [
          {
            type: 'text',
            text: 'Nghe câu hỏi bằng giọng nói này và trả lời trực tiếp bằng tiếng Việt ngắn gọn, rõ ràng.'
          },
          {
            type: 'audio',
            data: oggB64,
            mime_type: 'audio/ogg'
          }
        ],
        resetChat
      })
    },

    async runInteraction({ userDisplayText, apiInput, resetChat = false }) {
      const apiKey = this.getApiKey()
      if (!apiKey) {
        this.state.lastError = 'Chưa có Gemini API Key. Mở Zepp App → Cài đặt WearGemini để dán key.'
        this.settings.setItem('gemini_status', this.state.lastError)
        this.pushWatchState()
        return this.buildClientState()
      }

      if (resetChat) {
        this.state.history = []
        this.state.lastInteractionId = ''
      }

      this.state.lastError = ''
      this.state.busy = true
      this.state.history.push({ role: 'user', text: userDisplayText, ts: Date.now() })
      this.saveHistory()
      this.settings.setItem('gemini_status', 'Đang hỏi Gemini...')
      this.pushWatchState()

      const model = this.getModelId()
      const retryDelays = [0, 1500, 2500]
      try {
        let result = null
        let overloaded = false
        for (let i = 0; i < retryDelays.length; i++) {
          if (retryDelays[i] > 0) {
            await new Promise((resolve) => setTimeout(resolve, retryDelays[i]))
          }
          result = await this.callInteractionsApi(
            apiKey,
            model,
            apiInput,
            this.state.lastInteractionId
          )
          // Retry cleanly if previous_interaction_id expired or rejected (400)
          if (result.status === 400 && this.state.lastInteractionId) {
            this.state.lastInteractionId = ''
            result = await this.callInteractionsApi(apiKey, model, apiInput, '')
          }
          const errMsg = (result.data && result.data.error && result.data.error.message) || ''
          overloaded =
            result.status === 503 ||
            result.status === 502 ||
            result.status === 504 ||
            /high demand|overloaded|unavailable/i.test(errMsg)
          if (!overloaded) break
        }

        if (result.status === 401 || result.status === 403) {
          throw new Error('API Key không hợp lệ hoặc chưa bật quyền.')
        }
        if (result.status === 429) {
          throw new Error('Quá giới hạn lượt hỏi, thử lại sau vài giây.')
        }
        if (overloaded) {
          throw new Error(`${model} đang quá tải tạm thời, thử lại sau vài giây.`)
        }
        if (result.status >= 400) {
          const msg = result.data && result.data.error && result.data.error.message
          throw new Error(msg || `Lỗi máy chủ (${result.status})`)
        }

        const reply = extractInteractionText(result.data)
        if (!reply) {
          throw new Error('Gemini trả về phản hồi trống.')
        }

        if (result.data && result.data.id) {
          this.state.lastInteractionId = result.data.id
        }
        this.state.history.push({ role: 'model', text: stripMarkdownForWatch(reply), ts: Date.now() })
        this.settings.setItem('gemini_status', `Đã trả lời (${model})`)
      } catch (err) {
        this.state.lastError = err.message || 'Lỗi kết nối mạng'
        this.settings.setItem('gemini_status', `Lỗi: ${this.state.lastError}`)
      } finally {
        this.state.busy = false
        this.saveHistory()
        this.pushWatchState()
      }

      return this.buildClientState()
    },

    clearChat() {
      this.state.history = []
      this.state.lastInteractionId = ''
      this.state.lastError = ''
      this.state.busy = false
      this.settings.setItem('last_reply_preview', '')
      this.settings.setItem('gemini_status', 'Đã bắt đầu cuộc trò chuyện mới.')
      this.saveHistory()
      this.pushWatchState()
    },

    async onSettingsChange(change) {
      if (!change || !change.key) return
      if (change.key === 'ask_trigger' && change.newValue) {
        try {
          const parsed = JSON.parse(change.newValue)
          if (parsed && parsed.prompt) {
            await this.askGemini(parsed.prompt, false)
          }
        } catch (e) {}
      } else if (change.key === 'clear_trigger' && change.newValue) {
        this.clearChat()
      } else if (change.key === 'api_key' || change.key === 'model_id') {
        if (change.key === 'model_id') {
          this.state.lastInteractionId = ''
        }
        this.pushWatchState()
      }
    },

    async onRequest(req, res) {
      const { method, params = {} } = req || {}
      try {
        if (method === 'GET_CHAT_STATE') {
          res(null, this.buildClientState())
          return
        }
        if (method === 'ASK_GEMINI') {
          const out = await this.askGemini(params.prompt, Boolean(params.newChat))
          res(null, out)
          return
        }
        if (method === 'ASK_GEMINI_AUDIO') {
          const out = await this.askGeminiAudio(params.audioB64, Boolean(params.newChat))
          res(null, out)
          return
        }
        if (method === 'CLEAR_CHAT') {
          this.clearChat()
          res(null, this.buildClientState())
          return
        }
        res(null, { error: 'UNKNOWN_METHOD' })
      } catch (err) {
        res(null, { error: err.message || String(err) })
      }
    }
  })
)
