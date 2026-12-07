import * as hmUI from '@zos/ui'
import { BasePage } from '@zeppos/zml/base-page'
import { push } from '@zos/router'
import { formatConversation } from '../utils/gemini'

const SCREEN_SIZE = 466

SecondaryWidget(
  BasePage({
    state: {
      history: []
    },

    onInit() {},

    build() {
      hmUI.createWidget(hmUI.widget.FILL_RECT, {
        x: 0,
        y: 0,
        w: SCREEN_SIZE,
        h: SCREEN_SIZE,
        color: 0x000000
      })

      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 113,
        y: 34,
        w: 240,
        h: 34,
        color: 0x60a5fa,
        text_size: 26,
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V,
        text: 'WearGemini'
      })

      this.previewText = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 78,
        y: 82,
        w: 310,
        h: 246,
        color: 0xf1f5f9,
        text_size: 22,
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP,
        text: 'Chạm nút dưới để nói hoặc hỏi Gemini 4...'
      })

      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: 113,
        y: 346,
        w: 240,
        h: 54,
        radius: 27,
        normal_color: 0x2563eb,
        press_color: 0x1d4ed8,
        color: 0xffffff,
        text_size: 21,
        text: 'Hỏi Gemini ngay',
        click_func: () => {
          try {
            push({ url: 'page/index' })
          } catch (e) {}
        }
      })

      this.syncFromPhone()
    },

    onResume() {
      this.syncFromPhone()
    },

    onCall(req) {
      if (req && req.method === 'CHAT_UPDATE' && req.params && Array.isArray(req.params.history)) {
        this.state.history = req.params.history
        this.renderPreview()
      }
    },

    syncFromPhone() {
      this.request({ method: 'GET_CHAT_STATE', params: {} })
        .then((res) => {
          if (res && Array.isArray(res.history)) {
            this.state.history = res.history
            this.renderPreview()
          }
        })
        .catch(() => {})
    },

    renderPreview() {
      const txt =
        this.state.history.length > 0
          ? formatConversation(this.state.history.slice(-2))
          : 'Chạm nút dưới để nói hoặc hỏi Gemini 4...'
      this.previewText.setProperty(hmUI.prop.TEXT, txt)
    }
  })
)
