import * as hmUI from '@zos/ui'
import { BasePage } from '@zeppos/zml/base-page'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { onGesture, offGesture, GESTURE_RIGHT } from '@zos/interaction'
import * as zosMedia from '@zos/media'
import { statSync, openSync, readSync, closeSync, rmSync, O_RDONLY } from '@zos/fs'
import { queryPermission, requestPermission } from '@zos/app'
import { modelBadgeLabel, formatConversation } from '../utils/gemini'
import { bytesToBase64 } from '../utils/ogg-opus'

const SCREEN_SIZE = 466
const VIEW_W = 358
const TEXT_W = 342
const VOICE_DATA_URI = 'data://voice_ask.opus'
const VOICE_FS_CANDIDATES = ['voice_ask.opus', 'data://voice_ask.opus']
const MAX_RECORD_SEC = 15
const MAX_AUDIO_BYTES = 64 * 1024

function drawGeminiSparkle(canvas) {
  canvas.clear({ x: 0, y: 0, w: 22, h: 22 })
  canvas.setPaint({ color: 0x60a5fa, line_width: 3 })
  canvas.drawLine({ x1: 11, y1: 2, x2: 11, y2: 20, color: 0x60a5fa })
  canvas.drawLine({ x1: 2, y1: 11, x2: 20, y2: 11, color: 0x60a5fa })
  canvas.drawCircle({ center_x: 11, center_y: 11, radius: 4, color: 0xa78bfa })
  canvas.drawCircle({ center_x: 11, center_y: 11, radius: 2, color: 0xffffff })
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

      // Circular bezel track & live status halo (r = 231, inner edge 225px)
      hmUI.createWidget(hmUI.widget.ARC, {
        x: 2,
        y: 2,
        w: 462,
        h: 462,
        radius: 231,
        start_angle: -90,
        end_angle: 270,
        line_width: 6,
        color: 0x0f172a
      })

      this.statusArc = hmUI.createWidget(hmUI.widget.ARC, {
        x: 2,
        y: 2,
        w: 462,
        h: 462,
        radius: 231,
        start_angle: -135,
        end_angle: -45,
        line_width: 6,
        color: 0x2563eb
      })

      // Upper chord header + live status hint (y: 26..80, centered inside upper circle)
      const sparkle = hmUI.createWidget(hmUI.widget.CANVAS, {
        x: 156,
        y: 31,
        w: 22,
        h: 22
      })
      drawGeminiSparkle(sparkle)

      this.titleText = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 184,
        y: 27,
        w: 126,
        h: 28,
        color: 0xf8fafc,
        text_size: 21,
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.CENTER_V,
        text: 'Gemini H4'
      })

      this.statusLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 108,
        y: 57,
        w: 250,
        h: 22,
        color: 0x64748b,
        text_size: 15,
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V,
        text: 'Chạm Nói để hỏi · Vuốt đọc'
      })

      // Seamless OLED wide-equator scrollable chat reader (no boxy card edges, x: 54..412)
      this.chatContainer = hmUI.createWidget(hmUI.widget.VIEW_CONTAINER, {
        x: 54,
        y: 88,
        w: VIEW_W,
        h: 238
      })
      this.chatText = null

      // Curved 3-button circular dock (7:30 Gõ chữ · 6:00 Mic Orb · 4:30 Mới)
      this.typeBtn = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 88,
        y: 344,
        w: 92,
        h: 52,
        radius: 26,
        normal_color: 0x162032,
        press_color: 0x26354d,
        color: 0xe2e8f0,
        text_size: 18,
        text: 'Gõ chữ',
        click_func: () => this.openPromptInput('')
      })

      this.micHalo = hmUI.createWidget(hmUI.widget.CIRCLE, {
        center_x: 233,
        center_y: 377,
        radius: 46,
        color: 0x172554
      })

      this.micBtn = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 192,
        y: 336,
        w: 82,
        h: 82,
        radius: 41,
        normal_color: 0x2563eb,
        press_color: 0x1d4ed8,
        color: 0xffffff,
        text_size: 21,
        text: 'Nói',
        click_func: () => this.toggleVoiceRecord()
      })

      this.newBtn = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 286,
        y: 344,
        w: 92,
        h: 52,
        radius: 26,
        normal_color: 0x162032,
        press_color: 0x26354d,
        color: 0x93c5fd,
        text_size: 18,
        text: 'Mới',
        click_func: () => this.clearChat()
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
      if (this.stopFallbackTimer) {
        clearTimeout(this.stopFallbackTimer)
        this.stopFallbackTimer = null
      }
    },

    onRecorderStopped() {
      this.stopRecordTimer()
      const shouldSend = this.state.pendingVoiceSend
      this.state.recording = false
      this.state.pendingVoiceSend = false
      if (shouldSend) {
        this.sendRecordedVoice()
      } else {
        this.renderChat()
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
      const createFn = zosMedia.create
      const mediaId = zosMedia.id
      if (typeof createFn !== 'function' || !mediaId || mediaId.RECORDER === undefined) {
        throw new Error('Không tìm thấy RECORDER trong @zos/media')
      }
      const rec = createFn(mediaId.RECORDER)
      if (!rec) {
        throw new Error('create(RECORDER) trả về rỗng')
      }
      if (typeof rec.addEventListener === 'function') {
        if (rec.event && rec.event.STOP !== undefined) {
          rec.addEventListener(rec.event.STOP, () => this.onRecorderStopped())
        } else {
          rec.addEventListener((ev) => {
            if (ev === 'stop' || ev === 1 || (rec.event && ev === rec.event.STOP)) {
              this.onRecorderStopped()
            }
          })
        }
      }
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
          const st = queryPermission({ permissions: ['device:os.mic'] })
          if (Array.isArray(st) && st[0] === 0) {
            const reqRes = requestPermission({
              permissions: ['device:os.mic'],
              callback: (res) => {
                if (res && res[0] !== 0) {
                  this.startVoiceRecording()
                } else {
                  this.state.lastError = 'Chưa được cấp quyền Micro trên đồng hồ.'
                  this.renderChat()
                }
              }
            })
            if (reqRes === 0) return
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
      let step = 'init'
      try {
        step = 'create'
        const rec = this.ensureRecorder()
        step = 'codec'
        const opusCodec =
          rec.codec && rec.codec.OPUS !== undefined
            ? rec.codec.OPUS
            : zosMedia.codec && zosMedia.codec.OPUS !== undefined
              ? zosMedia.codec.OPUS
              : undefined
        if (typeof rec.setFormat === 'function') {
          if (opusCodec === undefined) {
            const keys = Object.keys(rec.codec || zosMedia.codec || {}).join(',')
            throw new Error(`Thiếu codec.OPUS (${keys || 'empty'})`)
          }
          step = 'setFormat'
          rec.setFormat(opusCodec, { target_file: VOICE_DATA_URI })
        }
        if (typeof rec.prepare === 'function') {
          try {
            rec.prepare()
          } catch (e) {}
        }
        if (typeof rec.start !== 'function') {
          throw new Error('RECORDER thiếu start()')
        }
        step = 'start'
        rec.start()
      } catch (e) {
        this.state.recording = false
        this.state.pendingVoiceSend = false
        const detail = e && e.message ? e.message : String(e || '')
        this.state.lastError = `Mic (${step}): ${detail || 'Thiết bị từ chối ghi âm'}`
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
      this.stopFallbackTimer = setTimeout(() => {
        if (this.state.pendingVoiceSend) {
          this.onRecorderStopped()
        }
      }, 700)
      try {
        this.recorder.stop()
      } catch (e) {
        this.onRecorderStopped()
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
      if (this.statusArc) {
        try {
          if (this.state.recording) {
            const sweep = Math.max(12, Math.round((this.state.recordSec / MAX_RECORD_SEC) * 360))
            this.statusArc.setProperty(hmUI.prop.START_ANGLE, -90)
            this.statusArc.setProperty(hmUI.prop.END_ANGLE, -90 + sweep)
            this.statusArc.setProperty(hmUI.prop.COLOR, 0xef4444)
          } else if (this.state.busy) {
            this.statusArc.setProperty(hmUI.prop.START_ANGLE, -155)
            this.statusArc.setProperty(hmUI.prop.END_ANGLE, -25)
            this.statusArc.setProperty(hmUI.prop.COLOR, 0x60a5fa)
          } else {
            this.statusArc.setProperty(hmUI.prop.START_ANGLE, -135)
            this.statusArc.setProperty(hmUI.prop.END_ANGLE, -45)
            this.statusArc.setProperty(hmUI.prop.COLOR, 0x2563eb)
          }
        } catch (e) {}
      }
      if (this.statusLabel) {
        if (this.state.recording) {
          this.statusLabel.setProperty(hmUI.prop.MORE, {
            color: 0xfca5a5,
            text: `Đang nghe ${this.state.recordSec}/${MAX_RECORD_SEC}s · Bấm Gửi`
          })
        } else if (this.state.busy) {
          this.statusLabel.setProperty(hmUI.prop.MORE, {
            color: 0x93c5fd,
            text: 'Đang hỏi Gemini...'
          })
        } else if (!this.state.hasKey) {
          this.statusLabel.setProperty(hmUI.prop.MORE, {
            color: 0xfbbf24,
            text: 'Chưa có API Key trong Zepp App'
          })
        } else {
          this.statusLabel.setProperty(hmUI.prop.MORE, {
            color: 0x64748b,
            text: 'Chạm Nói để hỏi · Vuốt đọc'
          })
        }
      }
      if (this.micHalo) {
        try {
          this.micHalo.setProperty(
            hmUI.prop.COLOR,
            this.state.recording ? 0x7f1d1d : this.state.busy ? 0x1e3a8a : 0x172554
          )
        } catch (e) {}
      }
      if (!this.micBtn) return
      if (this.state.recording) {
        this.micBtn.setProperty(hmUI.prop.MORE, {
          normal_color: 0xdc2626,
          press_color: 0xb91c1c,
          text: `Gửi\n${this.state.recordSec}s`
        })
      } else {
        this.micBtn.setProperty(hmUI.prop.MORE, {
          normal_color: 0x2563eb,
          press_color: 0x1d4ed8,
          text: this.state.busy ? 'Chờ...' : 'Nói'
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
        body = `Đang thu âm (${this.state.recordSec}/${MAX_RECORD_SEC}s)...\n\nHãy nói câu hỏi của bạn, sau đó bấm nút đỏ "Gửi" ở giữa.`
      } else if (!this.state.hasKey) {
        body = 'Chưa có Gemini API Key\n\nMở Zepp App trên ĐT → Thiết bị → WearGemini → Cài đặt để dán Key miễn phí từ aistudio.google.com/apikey.'
      } else if (this.state.lastError) {
        const cleanErr = String(this.state.lastError).replace(/\s*\(https?:\/\/[^\s)]+\)/g, '')
        body = `${body}\n\n[Lỗi]: ${cleanErr}`
      }

      if (body === this.state.renderedContent && this.chatText) return
      this.state.renderedContent = body

      let textH = 226
      try {
        const layout = hmUI.getTextLayout(body, {
          text_size: 21,
          text_width: TEXT_W,
          wrapped: 1
        })
        if (layout && typeof layout.height === 'number') {
          textH = Math.max(226, layout.height + 24)
        }
      } catch (e) {
        textH = Math.max(226, Math.ceil(body.length / 27) * 28 + 36)
      }

      if (this.chatText) {
        try {
          hmUI.deleteWidget(this.chatText)
        } catch (e) {}
        this.chatText = null
      }

      this.chatText = this.chatContainer.createWidget(hmUI.widget.TEXT, {
        x: 8,
        y: 8,
        w: TEXT_W,
        h: textH,
        color: 0xf1f5f9,
        text_size: 21,
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: body
      })
    }
  })
)
