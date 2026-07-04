'use client'
// 用户反馈管理：与「审核」平级的独立页面，来自 /v1/admin/feedback。
import { useCallback, useEffect, useState } from 'react'
import { Loader2, CheckCircle2, XCircle, X } from 'lucide-react'
import { listFeedback, resolveFeedback, ignoreFeedback, type Feedback } from '@/lib/api/admin'

const statusOptions = ['open', 'resolved', 'ignored']

const statusBadge: Record<string, string> = {
  open: 'bg-yellow-50 text-dc-yellow',
  resolved: 'bg-green-50 text-dc-green',
  ignored: 'bg-dc-subtle text-dc-text-3',
}

const typeLabel: Record<string, string> = { general: '一般反馈', bug: 'Bug' }

function Badge({ status }: { status: string }) {
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${statusBadge[status] ?? 'bg-dc-subtle text-dc-text-3'}`}>
      {status}
    </span>
  )
}

export default function AdminFeedbackPage() {
  const [statusFilter, setStatusFilter] = useState('')
  const [list, setList] = useState<Feedback[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [detail, setDetail] = useState<Feedback | null>(null)
  const [note, setNote] = useState('')

  const refresh = useCallback(() => {
    setError(null)
    setList(null)
    listFeedback(statusFilter ? { status: statusFilter } : undefined)
      .then(setList)
      .catch(err => setError(err instanceof Error ? err.message : '加载失败'))
  }, [statusFilter])

  useEffect(() => { refresh() }, [refresh])
  useEffect(() => { setDetail(null); setNote('') }, [statusFilter])

  async function act(id: string, action: () => Promise<unknown>) {
    setBusy(id)
    setError(null)
    try {
      await action()
      setDetail(null)
      setNote('')
      refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy(null)
    }
  }

  const loading = list === null

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-base font-bold text-dc-text-1">用户反馈</h1>
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="text-xs border border-dc-border rounded-md px-2 py-1.5 bg-white text-dc-text-2"
        >
          <option value="">全部状态</option>
          {statusOptions.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      {error && <div className="text-sm text-dc-red">{error}</div>}
      {loading && (
        <div className="flex items-center text-dc-text-3 text-sm py-8 justify-center">
          <Loader2 size={15} className="animate-spin mr-2" />加载中…
        </div>
      )}

      {list && (
        <div className="dc-card divide-y divide-dc-border">
          {list.length === 0 && <div className="px-5 py-8 text-center text-sm text-dc-text-3">没有符合条件的反馈</div>}
          {list.map(f => (
            <button
              key={f.id}
              onClick={() => { setDetail(f); setNote('') }}
              className="w-full px-5 py-3.5 flex items-center gap-4 text-left hover:bg-dc-subtle/50"
            >
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-dc-text-1 truncate">{f.content}</div>
                <div className="text-xs text-dc-text-3 mt-0.5">
                  {typeLabel[f.type] ?? f.type}
                  {typeof f.context?.page_path === 'string' ? ` · ${f.context.page_path}` : ''}
                  {' · '}{new Date(f.created_at).toLocaleString('zh-CN')}
                </div>
              </div>
              <Badge status={f.status} />
            </button>
          ))}
        </div>
      )}

      {detail && (
        <div className="fixed inset-0 z-50" onClick={() => setDetail(null)}>
          <div className="absolute inset-0 bg-black/30" />
          <div
            className="absolute right-0 top-0 h-full w-full max-w-md bg-white shadow-xl overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white border-b border-dc-border px-5 py-4 flex items-center justify-between">
              <h3 className="text-sm font-bold text-dc-text-1 truncate pr-4">{typeLabel[detail.type] ?? detail.type}</h3>
              <button onClick={() => setDetail(null)} className="p-1 text-dc-text-3 hover:text-dc-text-1"><X size={16} /></button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex items-center gap-2 text-xs text-dc-text-3">
                <Badge status={detail.status} />
                <span>{new Date(detail.created_at).toLocaleString('zh-CN')}</span>
              </div>

              <div>
                <div className="text-xs font-medium text-dc-text-3 mb-1">反馈内容</div>
                <div className="bg-dc-subtle rounded-lg p-3 text-xs text-dc-text-2 whitespace-pre-wrap">{detail.content}</div>
              </div>

              {detail.screenshot_url && (
                <div>
                  <div className="text-xs font-medium text-dc-text-3 mb-1">截图</div>
                  <img src={detail.screenshot_url} alt="反馈截图" className="rounded-lg border border-dc-border max-w-full" />
                </div>
              )}

              {typeof detail.context?.page_path === 'string' && (
                <div className="text-xs text-dc-text-3">页面路径：{detail.context.page_path}</div>
              )}

              {detail.admin_note && (
                <div>
                  <div className="text-xs font-medium text-dc-text-3 mb-1">处理备注</div>
                  <div className="text-sm text-dc-text-2">{detail.admin_note}</div>
                </div>
              )}

              {detail.status === 'open' && (
                <div className="border-t border-dc-border pt-4 space-y-3">
                  <textarea
                    className="dc-input text-sm"
                    rows={2}
                    placeholder="处理备注（可选）"
                    value={note}
                    onChange={e => setNote(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <button
                      disabled={busy === detail.id}
                      onClick={() => act(detail.id, () => resolveFeedback(detail.id, note.trim() || undefined))}
                      className="flex-1 btn-primary py-2.5 text-sm flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      <CheckCircle2 size={14} /> 标记已处理
                    </button>
                    <button
                      disabled={busy === detail.id}
                      onClick={() => act(detail.id, () => ignoreFeedback(detail.id, note.trim() || undefined))}
                      className="flex-1 py-2.5 text-sm border border-dc-border rounded-lg text-dc-red hover:bg-red-50 flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      <XCircle size={14} /> 忽略
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
