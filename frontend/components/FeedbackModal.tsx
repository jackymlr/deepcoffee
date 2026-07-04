'use client'
// 全局反馈弹窗：一般反馈 / Bug 上报（可选截图），提交后仅管理员在后台可见。
// 自动带上当前页面路径 + 一个随机 trace_id，方便管理员定位问题；不采集对话内容。
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Loader2, X, MessageSquareWarning } from 'lucide-react'
import { createFeedback } from '@/lib/api/feedback'

type FeedbackType = 'general' | 'bug'
const CONTENT_MAX_LENGTH = 2000

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export default function FeedbackModal({ onClose }: { onClose: () => void }) {
  const pathname = usePathname()
  const [type, setType] = useState<FeedbackType>('general')
  const [content, setContent] = useState('')
  const [screenshot, setScreenshot] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      setScreenshot(await readFileAsDataUrl(file))
    } catch {
      setError('截图读取失败，请重试')
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = content.trim()
    if (!trimmed) { setError('请填写反馈内容'); return }
    setSubmitting(true)
    setError(null)
    try {
      await createFeedback({
        type,
        content: trimmed,
        screenshot: type === 'bug' ? screenshot : null,
        page_path: pathname ?? undefined,
        trace_id: crypto.randomUUID(),
      })
      setDone(true)
    } catch {
      setError('提交失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-modal-title"
    >
      <div className="dc-card w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <MessageSquareWarning size={18} className="text-dc-accent" />
            <h2 id="feedback-modal-title" className="text-base font-bold text-dc-text-1">反馈问题 / 建议</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭"
            className="w-11 h-11 -m-2.5 rounded-lg text-dc-text-3 hover:bg-dc-subtle flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        {done ? (
          <div className="text-center py-4">
            <p className="text-sm text-dc-text-1 font-medium mb-1">已收到你的反馈，谢谢！</p>
            <p className="text-xs text-dc-text-3 mb-4">我们会尽快处理。</p>
            <button onClick={onClose} className="btn-primary w-full py-2.5 text-sm">关闭</button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="flex gap-2">
              {(['general', 'bug'] as FeedbackType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setType(t)}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${
                    type === t
                      ? 'border-dc-accent bg-dc-accent-light text-dc-accent'
                      : 'border-dc-border text-dc-text-2 hover:bg-dc-subtle'
                  }`}
                >
                  {t === 'general' ? '一般反馈' : 'Bug 上报'}
                </button>
              ))}
            </div>
            <div>
              <label htmlFor="feedback-content" className="text-xs text-dc-text-3 mb-1.5 block">
                {type === 'bug' ? '问题描述' : '反馈内容'}
              </label>
              <textarea
                id="feedback-content"
                className="dc-input min-h-[100px] resize-none"
                placeholder={type === 'bug' ? '描述遇到的问题，比如操作步骤和预期结果……' : '有什么建议或想法，都可以告诉我们……'}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                maxLength={CONTENT_MAX_LENGTH}
                autoFocus
              />
              <div className="text-xs text-dc-text-3 text-right mt-1">{content.length}/{CONTENT_MAX_LENGTH}</div>
            </div>
            {type === 'bug' && (
              <div>
                <label className="text-xs text-dc-text-3 mb-1.5 block">截图（可选）</label>
                <input type="file" accept="image/*" onChange={handleFile} className="text-xs" />
                {screenshot && (
                  <img src={screenshot} alt="截图预览" className="mt-2 max-h-32 rounded-lg border border-dc-border" />
                )}
              </div>
            )}
            {error && <p className="text-xs text-dc-red">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="btn-primary w-full py-2.5 text-sm disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              提交反馈
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
