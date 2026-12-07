import * as hmUI from '@zos/ui'
import { BasePage } from '@zeppos/zml/base-page'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { onGesture, offGesture, GESTURE_RIGHT } from '@zos/interaction'
import { modelBadgeLabel, formatConversation } from '../utils/gemini'

const SCREEN_SIZE = 466
const VIEW_W = 298
const TEXT_W = 286

function drawGeminiSparkle(canvas) {
  canvas.clear({ x: 0, y: 0, w: 24, h: 24 })
  canvas.setPaint({ color: 0x60a5fa, line_width: 3 })
  canvas.drawLine({ x1: 12, y1: 2, x2: 12, y2: 22, color: 0x60a5fa })
  canvas.drawLine({ x1: 2, y1: 12, x2: 22, y2: 12, color: 0x60a5fa })
  canvas.drawCircle({ center_x: 12, center_y: 12, radius: 5, color: 0xa78bfa })
  canvas.drawCircle({ center_x: 12, center_y: 12, radius: 2, color: 0xffffff })
}

Page(
  BasePage({
    state: {
      history: [],
      busy: false,
      modelId: 'gemini-4-hydrogen',
      hasKey: true,
      lastError: '',
      renderedContent: ''
    },

    onInit() {
      this.gestureCallback = (ev) => {
        if (ev === GESTURE_RIGHT) return false
        return false
      }
    },

    build() {
      try {
        setPageBrightTime({ brightTime: 120000 })
      } catch (e) {}
      onGesture({ callback: this.gestureCallback })

      hmUI.createWidget(hmUI.widget.FILL_RECT, {
        x: 0,
        y: 0,
        w: SCREEN_SIZE,
        h: SCREEN_SIZE,
        color: 0x000000
      })

      // Top Header (y: 28..58, centered inside circle)
      const sparkle = hmUI.createWidget(hmUI.widget.CANVAS, {
        x: 150,
        y: 32,
        w: 24,
        h: 24
      })
      drawGeminiSparkle(sparkle)

      this.titleText = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 176,
        y: 30,
        w: 96,
        h: 28,
        color: 0xffffff,
        text_size: 20,
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.CENTER_V,
        text: 'Gemini H4'
      })

      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 274,
        y: 31,
        w: 46,
        h: 26,
        radius: 13,
        normal_color: 0x1e293b,
        press_color: 0x334155,
        color: 0x93c5fd,
        text_size: 16,
        text: 'Mới',
        click_func: () => this.clearChat()
      })

      // Scrollable Chat Reader Container (x: 84, y: 68, w: 298, h: 244)
      this.chatContainer = hmUI.createWidget(hmUI.widget.VIEW_CONTAINER, {
        x: 84,
        y: 68,
        w: VIEW_W,
        h: 244
      })
      this.chatText = null

      // Quick-prompt chips (y: 318..354)
      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 82,
        y: 318,
        w: 92,
        h: 36,
        radius: 18,
        normal_color: 0x0f172a,
        press_color: 0x1e293b,
        color: 0x93c5fd,
        text_size: 17,
        text: 'Dịch Việt',
        click_func: () => this.openPromptInput('Dịch sang tiếng Việt: ')
      })

      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 180,
        y: 318,
        w: 106,
        h: 36,
        radius: 18,
        normal_color: 0x0f172a,
        press_color: 0x1e293b,
        color: 0x93c5fd,
        text_size: 17,
        text: 'Giải thích',
        click_func: () => this.openPromptInput('Giải thích đơn giản: ')
      })

      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 292,
        y: 318,
        w: 92,
        h: 36,
        radius: 18,
        normal_color: 0x0f172a,
        press_color: 0x1e293b,
        color: 0x93c5fd,
        text_size: 17,
        text: 'Tóm tắt',
        click_func: () => {
          if (this.state.history.length > 0) {
            this.askQuestion('Tóm tắt 3 ý chính ngắn gọn nhất từ câu trả lời trên')
          } else {
            this.openPromptInput('Tóm tắt ngắn gọn: ')
          }
        }
      })

      // Primary Voice / Keyboard Ask Button (x: 113, y: 362, w: 240, h: 52)
      this.askBtn = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 113,
        y: 362,
        w: 240,
        h: 52,
        radius: 26,
        normal_color: 0x2563eb,
        press_color: 0x1d4ed8,
        color: 0xffffff,
        text_size: 21,
        text: 'Nói / Hỏi Gemini',
        click_func: () => this.openPromptInput('')
      })

      this.renderChat()
      this.syncFromPhone()
    },

    onDestroy() {
      try {
        hmUI.deleteKeyboard()
      } catch (e) {}
      try {
        offGesture()
      } catch (e) {}
      try {
        resetPageBrightTime()
      } catch (e) {}
    },

    onCall(req) {
      if (req && req.method === 'CHAT_UPDATE' && req.params) {
        this.applyClientState(req.params)
      }
    },

    syncFromPhone() {
      this.request({ method: 'GET_CHAT_STATE', params: {} })
        .then((res) => {
          if (res) this.applyClientState(res)
        })
        .catch(() => {})
    },

    applyClientState(st) {
      if (Array.isArray(st.history)) this.state.history = st.history
      if (typeof st.busy === 'boolean') this.state.busy = st.busy
      if (st.modelId) this.state.modelId = st.modelId
      if (typeof st.hasKey === 'boolean') this.state.hasKey = st.hasKey
      this.state.lastError = st.lastError || ''
      this.renderChat()
    },

    openPromptInput(prefill) {
      if (this.state.busy) {
        hmUI.showToast({ text: 'Gemini đang trả lời...' })
        return
      }
      let mode = hmUI.inputType ? hmUI.inputType.CHAR : 0
      try {
        if (
          !prefill &&
          hmUI.inputType &&
          typeof hmUI.inputType.VOICE !== 'undefined' &&
          hmUI.keyboard &&
          typeof hmUI.keyboard.checkVoiceInputAvailable === 'function' &&
          hmUI.keyboard.checkVoiceInputAvailable()
        ) {
          mode = hmUI.inputType.VOICE
        }
      } catch (e) {}

      const launchKeyboard = (inputMode) => {
        hmUI.createKeyboard({
          inputType: inputMode,
          text: prefill || '',
          onComplete: (_ele, res) => {
            try {
              hmUI.deleteKeyboard()
            } catch (e) {}
            const q = res && res.data ? String(res.data).trim() : ''
            if (q && q !== prefill.trim()) {
              this.askQuestion(q)
            }
          },
          onCancel: () => {
            try {
              hmUI.deleteKeyboard()
            } catch (e) {}
          }
        })
      }

      try {
        launchKeyboard(mode)
      } catch (e) {
        try {
          launchKeyboard(hmUI.inputType ? hmUI.inputType.CHAR : 0)
        } catch (err) {
          hmUI.showToast({ text: 'Không mở được bàn phím' })
        }
      }
    },

    askQuestion(q) {
      const cleaned = String(q || '').trim()
      if (!cleaned) return
      try {
        setPageBrightTime({ brightTime: 120000 })
      } catch (e) {}
      this.state.busy = true
      this.state.lastError = ''
      this.state.history = [...this.state.history.slice(-7), { role: 'user', text: cleaned }]
      this.renderChat()

      this.request({ method: 'ASK_GEMINI', params: { prompt: cleaned } })
        .then((res) => {
          if (res) this.applyClientState(res)
        })
        .catch(() => {
          this.state.busy = false
          this.state.lastError = 'Mất kết nối tới Zepp App trên ĐT.'
          this.renderChat()
        })
    },

    clearChat() {
      this.state.history = []
      this.state.lastError = ''
      this.state.busy = false
      this.renderChat()
      this.request({ method: 'CLEAR_CHAT', params: {} }).catch(() => {})
      hmUI.showToast({ text: 'Cuộc trò chuyện mới' })
    },

    renderChat() {
      this.titleText.setProperty(hmUI.prop.TEXT, `Gemini ${modelBadgeLabel(this.state.modelId)}`)
      this.askBtn.setProperty(hmUI.prop.TEXT, this.state.busy ? 'Đang trả lời...' : 'Nói / Hỏi Gemini')

      let body = formatConversation(this.state.history, this.state.busy ? 'pending' : '')
      if (!this.state.hasKey) {
        body = 'Chưa có Gemini API Key.\n\nMở Zepp App trên ĐT → WearGemini → Cài đặt để dán Key miễn phí (aistudio.google.com).'
      } else if (this.state.lastError) {
        body = `${body}\n\n[Lỗi]: ${this.state.lastError}`
      }

      if (body === this.state.renderedContent && this.chatText) return
      this.state.renderedContent = body

      let textH = 230
      try {
        const layout = hmUI.getTextLayout(body, {
          text_size: 22,
          text_width: TEXT_W,
          wrapped: 1
        })
        if (layout && typeof layout.height === 'number') {
          textH = Math.max(230, layout.height + 24)
        }
      } catch (e) {
        textH = Math.max(230, Math.ceil(body.length / 22) * 30 + 40)
      }

      if (this.chatText) {
        try {
          hmUI.deleteWidget(this.chatText)
        } catch (e) {}
        this.chatText = null
      }

      this.chatText = this.chatContainer.createWidget(hmUI.widget.TEXT, {
        x: 6,
        y: 4,
        w: TEXT_W,
        h: textH,
        color: 0xf1f5f9,
        text_size: 22,
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: body
      })
    }
  })
)
