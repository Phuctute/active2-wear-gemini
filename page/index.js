import * as hmUI from '@zos/ui'
import { BasePage } from '@zeppos/zml/base-page'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { onGesture, offGesture, GESTURE_RIGHT } from '@zos/interaction'
import { create, id, codec } from '@zos/media'
import { statSync, openSync, readSync, closeSync, rmSync, O_RDONLY } from '@zos/fs'
import { queryPermission, requestPermission } from '@zos/app'
import { modelBadgeLabel, formatConversation } from '../utils/gemini'
import { bytesToBase64 } from '../utils/ogg-opus'

const SCREEN_SIZE = 466
const VIEW_W = 298
const TEXT_W = 286
const VOICE_DATA_URI = 'data://voice_ask.opus'
const VOICE_FS_CANDIDATES = ['voice_ask.opus', 'data://voice_ask.opus']
const MAX_RECORD_SEC = 15
const MAX_AUDIO_BYTES = 64 * 1024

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
      recording: false,
      recordSec: 0,
      pendingVoiceSend: false,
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

      // Bottom action bar inside safe circle (y: 362..412, x: 104..362, r_max <= 220.6px)
      this.typeBtn = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 104,
        y: 362,
        w: 106,
        h: 50,
        radius: 25,
        normal_color: 0x1e293b,
        press_color: 0x334155,
        color: 0xe2e8f0,
        text_size: 19,
        text: 'Gõ chữ',
        click_func: () => this.openPromptInput('')
      })

      this.micBtn = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 220,
        y: 362,
        w: 142,
        h: 50,
        radius: 25,
        normal_color: 0x2563eb,
        press_color: 0x1d4ed8,
        color: 0xffffff,
        text_size: 20,
        text: 'Nói (Mic)',
        click_func: () => this.toggleVoiceRecord()
      })

      this.renderChat()
      this.syncFromPhone()
    },

    onDestroy() {
      this.stopRecordTimer()
      this.state.pendingVoiceSend = false
      if (this.state.recording && this.recorder) {
        try {
          this.recorder.stop()
        } catch (e) {}
      }
      this.state.recording = false
      this.cleanupVoiceFile()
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
      if (this.state.recording) {
        hmUI.showToast({ text: 'Hãy dừng ghi âm trước' })
        return
      }
      if (this.state.busy) {
        hmUI.showToast({ text: 'Gemini đang trả lời...' })
        return
      }
      const mode = hmUI.inputType ? hmUI.inputType.CHAR : 0
      try {
        hmUI.createKeyboard({
          inputType: mode,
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
      } catch (e) {
        hmUI.showToast({ text: 'Không mở được bàn phím' })
      }
    },

    stopRecordTimer() {
      if (this.recordTimer) {
        clearInterval(this.recordTimer)
        this.recordTimer = null
      }
    },

    cleanupVoiceFile() {
      for (let i = 0; i < VOICE_FS_CANDIDATES.length; i++) {
        try {
          rmSync({ path: VOICE_FS_CANDIDATES[i] })
        } catch (e) {}
      }
    },

    readVoiceFileBytes() {
      for (let i = 0; i < VOICE_FS_CANDIDATES.length; i++) {
        const path = VOICE_FS_CANDIDATES[i]
        try {
          const info = statSync({ path })
          if (info && info.size > 0) {
            const readLen = Math.min(info.size, MAX_AUDIO_BYTES)
            const fd = openSync({ path, flag: O_RDONLY })
            if (fd < 0) continue
            try {
              const buf = new ArrayBuffer(readLen)
              const bytesRead = readSync({ fd, buffer: buf })
              const actual = typeof bytesRead === 'number' && bytesRead > 0 ? Math.min(readLen, bytesRead) : readLen
              return new Uint8Array(buf, 0, actual)
            } finally {
              closeSync({ fd })
            }
          }
        } catch (e) {}
      }
      return null
    },

    ensureRecorder() {
      if (this.recorder) return this.recorder
      const rec = create(id.RECORDER)
      rec.addEventListener(rec.event.STOP, () => {
        this.stopRecordTimer()
        const shouldSend = this.state.pendingVoiceSend
        this.state.recording = false
        this.state.pendingVoiceSend = false
        if (shouldSend) {
          this.sendRecordedVoice()
        } else {
          this.renderChat()
        }
      })
      this.recorder = rec
      return rec
    },

    toggleVoiceRecord() {
      if (this.state.busy) {
        hmUI.showToast({ text: 'Gemini đang trả lời...' })
        return
      }
      if (this.state.recording) {
        this.finishVoiceRecording()
        return
      }
      if (!this.state.hasKey) {
        hmUI.showToast({ text: 'Cần dán API Key trong Zepp App' })
        return
      }
      this.requestMicAndStart()
    },

    requestMicAndStart() {
      try {
        if (typeof queryPermission === 'function' && typeof requestPermission === 'function') {
          const st = queryPermission({ permissions: ['device:os.audio'] })
          if (Array.isArray(st) && st[0] === 0) {
            const reqRes = requestPermission({
              permissions: ['device:os.audio'],
              callback: (res) => {
                if (res && res[0] === 2) {
                  this.startVoiceRecording()
                } else {
                  hmUI.showToast({ text: 'Chưa được cấp quyền micro' })
                }
              }
            })
            if (reqRes === 0) return
            if (reqRes === 1) {
              hmUI.showToast({ text: 'Chưa được cấp quyền micro' })
              return
            }
          }
        }
      } catch (e) {}
      this.startVoiceRecording()
    },

    startVoiceRecording() {
      try {
        setPageBrightTime({ brightTime: 120000 })
      } catch (e) {}
      this.cleanupVoiceFile()
      let rec
      try {
        rec = this.ensureRecorder()
        rec.setFormat(codec.OPUS, { target_file: VOICE_DATA_URI })
        rec.start()
      } catch (e) {
        this.state.recording = false
        this.state.pendingVoiceSend = false
        this.state.lastError = 'Thiết bị chưa bật được micro.'
        this.renderChat()
        return
      }

      this.state.lastError = ''
      this.state.recording = true
      this.state.recordSec = 0
      this.state.pendingVoiceSend = false
      this.renderChat()

      this.stopRecordTimer()
      this.recordTimer = setInterval(() => {
        if (!this.state.recording) {
          this.stopRecordTimer()
          return
        }
        this.state.recordSec += 1
        this.updateMicButtonLabel()
        if (this.state.recordSec >= MAX_RECORD_SEC) {
          this.finishVoiceRecording()
        }
      }, 1000)
    },

    finishVoiceRecording() {
      if (!this.state.recording || this.state.pendingVoiceSend) return
      this.stopRecordTimer()
      this.state.pendingVoiceSend = true
      try {
        this.recorder.stop()
      } catch (e) {
        this.state.recording = false
        this.state.pendingVoiceSend = false
        this.sendRecordedVoice()
      }
    },

    sendRecordedVoice() {
      const bytes = this.readVoiceFileBytes()
      this.cleanupVoiceFile()
      if (!bytes || bytes.length < 16) {
        this.state.lastError = 'Chưa thu được giọng nói. Bấm Nói (Mic) và thử nói rõ hơn.'
        this.renderChat()
        return
      }
      const audioB64 = bytesToBase64(bytes)
      this.state.busy = true
      this.state.lastError = ''
      this.state.history = [...this.state.history.slice(-7), { role: 'user', text: '[Tin nhắn thoại]' }]
      this.renderChat()

      this.request({ method: 'ASK_GEMINI_AUDIO', params: { audioB64 } })
        .then((res) => {
          if (res) this.applyClientState(res)
        })
        .catch(() => {
          this.state.busy = false
          this.state.lastError = 'Mất kết nối hoặc file âm thanh quá dài.'
          this.renderChat()
        })
    },

    updateMicButtonLabel() {
      if (!this.micBtn) return
      if (this.state.recording) {
        this.micBtn.setProperty(hmUI.prop.MORE, {
          normal_color: 0xdc2626,
          press_color: 0xb91c1c,
          text: `Dừng (${this.state.recordSec}s)`
        })
      } else {
        this.micBtn.setProperty(hmUI.prop.MORE, {
          normal_color: 0x2563eb,
          press_color: 0x1d4ed8,
          text: this.state.busy ? 'Đang xử lý...' : 'Nói (Mic)'
        })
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
      this.updateMicButtonLabel()

      let body = formatConversation(this.state.history, this.state.busy ? 'pending' : '')
      if (this.state.recording) {
        body = `Đang thu âm từ mic đồng hồ (${this.state.recordSec}/${MAX_RECORD_SEC}s)...\n\nHãy nói câu hỏi của bạn, sau đó bấm nút đỏ "Dừng" để gửi cho Gemini.`
      } else if (!this.state.hasKey) {
        body = 'Chưa có Gemini API Key.\n\nGoogle không hỗ trợ đăng nhập tài khoản web trực tiếp trên đồng hồ. Mở Zepp App → Thiết bị → Ứng dụng → WearGemini để dán API Key miễn phí từ aistudio.google.com/apikey.'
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
