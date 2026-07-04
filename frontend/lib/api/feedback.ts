// 用户反馈提交（/v1/feedback），后台查看走 lib/api/admin.ts 的 Feedback 相关函数。
import { apiFetch } from './client'

export interface FeedbackCreateResponse {
  feedback_id: string
  status: 'open' | 'resolved' | 'ignored'
}

export function createFeedback(body: {
  type: 'general' | 'bug'
  content: string
  screenshot?: string | null
  page_path?: string
  trace_id?: string
}): Promise<FeedbackCreateResponse> {
  return apiFetch('/feedback', { method: 'POST', body: JSON.stringify(body) })
}
