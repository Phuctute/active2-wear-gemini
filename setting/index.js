const MODEL_OPTIONS = [
  { name: 'Gemini 4 Hydrogen (Cân bằng — khuyên dùng)', value: 'gemini-4-hydrogen' },
  { name: 'Gemini 3.5 Flash-Lite (Siêu nhanh)', value: 'gemini-3.5-flash-lite' },
  { name: 'Gemini 4 Neon (Thông minh nhất)', value: 'gemini-4-neon' }
]

AppSettingsPage({
  build(props) {
    const { settingsStorage } = props
    const apiKey = settingsStorage.getItem('api_key') || ''
    const modelId = settingsStorage.getItem('model_id') || 'gemini-4-hydrogen'
    const askInput = settingsStorage.getItem('ask_input') || ''
    const statusText =
      settingsStorage.getItem('gemini_status') ||
      'Lấy API Key miễn phí tại aistudio.google.com rồi dán vào bên trên.'
    const lastReply = settingsStorage.getItem('last_reply_preview') || 'Chưa có câu trả lời nào.'

    return View(
      {
        style: {
          padding: '16px',
          backgroundColor: '#f8fafc',
          color: '#0f172a',
          minHeight: '100vh'
        }
      },
      [
        Section(
          {
            title: 'WearGemini v1.1 — Cấu hình AI'
          },
          [
            Text(
              {
                paragraph: true,
                style: { color: '#475569', fontSize: '12px', marginBottom: '8px' }
              },
              'Google không cho app đồng hồ bên thứ 3 đăng nhập trực tiếp tài khoản gemini.google.com. Chỉ cần đăng nhập Google tại https://aistudio.google.com/apikey -> bấm "Create API key" (miễn phí) rồi dán 1 lần vào dưới:'
            ),
            TextInput({
              label: 'Gemini API Key (miễn phí tại aistudio.google.com/apikey)',
              placeholder: 'AIza...',
              settingsKey: 'api_key',
              value: apiKey
            }),
            Select({
              label: 'Chọn Model Gemini',
              settingsKey: 'model_id',
              options: MODEL_OPTIONS,
              value: modelId
            })
          ]
        ),
        Section(
          {
            title: 'Hỏi nhanh từ Điện thoại',
            style: { marginTop: '12px' }
          },
          [
            TextInput({
              label: 'Câu hỏi',
              placeholder: 'Nhập câu hỏi gửi sang đồng hồ...',
              settingsKey: 'ask_input',
              value: askInput
            })
          ]
        ),
        View(
          {
            style: {
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              marginTop: '12px'
            }
          },
          [
            Button({
              label: 'Gửi câu hỏi tới Gemini',
              style: {
                backgroundColor: '#2563eb',
                color: '#ffffff',
                borderRadius: '10px',
                padding: '12px',
                fontWeight: 'bold'
              },
              onClick: () => {
                const q = (settingsStorage.getItem('ask_input') || '').trim()
                if (!q) {
                  settingsStorage.setItem('gemini_status', 'Vui lòng nhập câu hỏi trước.')
                  return
                }
                settingsStorage.setItem('gemini_status', 'Đang gửi câu hỏi tới Gemini...')
                settingsStorage.setItem(
                  'ask_trigger',
                  JSON.stringify({ prompt: q, ts: Date.now() })
                )
              }
            }),
            Button({
              label: 'Cuộc trò chuyện mới (Xóa lịch sử)',
              style: {
                backgroundColor: '#334155',
                color: '#f8fafc',
                borderRadius: '10px',
                padding: '10px'
              },
              onClick: () => {
                settingsStorage.setItem('clear_trigger', String(Date.now()))
              }
            })
          ]
        ),
        Section(
          {
            title: 'Trạng thái & Câu trả lời gần nhất',
            style: { marginTop: '14px' }
          },
          [
            Text(
              {
                paragraph: true,
                style: { color: '#0369a1', fontSize: '13px', fontWeight: 'bold', marginBottom: '6px' }
              },
              statusText
            ),
            Text(
              {
                paragraph: true,
                style: { color: '#334155', fontSize: '13px' }
              },
              lastReply
            )
          ]
        )
      ]
    )
  }
})
