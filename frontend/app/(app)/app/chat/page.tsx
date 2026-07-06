'use client'
import { useState, useRef, useEffect, useLayoutEffect, Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  Send, AlertTriangle, AlertCircle, CheckCircle2, Clock,
  X, Globe, Square, Plus, Trash2,
} from 'lucide-react'
import { confirmBean, getBeans, getBeanEntityCatalog } from '@/lib/api/beans'
import {
  createEquipment,
  getEquipmentCatalog,
  listEquipment,
  EQUIPMENT_CATEGORY_LABEL,
  type EquipmentCatalogItem,
  type EquipmentCategory,
  type EquipmentProfile,
} from '@/lib/api/equipment'
import { Combobox, type ComboOption } from '@/components/Combobox'
import { BeanJar, DripperDrop, Kettle } from '@/components/CoffeeIcons'
import { entityCatalogOptions, beanFieldSuggestions, findBeanByName, formatShortDate, type BeanFieldSuggestions } from '@/lib/beans'

const EMPTY_BEAN_SUGGESTIONS: BeanFieldSuggestions = { processes: [], origins: [], varietals: [], roasters: [] }
import { softValidate, type FieldKind } from '@/lib/validate'
import { confirmBrew, getRecord, getRecords } from '@/lib/api/records'
import {
  sendCoffeaMessage,
  getCoffeaSession,
  patchCoffeaSessionResult,
  compressImage,
  mockSuggestions,
} from '@/lib/api/chat'
import { ApiError, isQuotaExceeded } from '@/lib/api/client'
import { QuotaNotice } from '@/components/QuotaNotice'
import { ChatMarkdown } from '@/components/ChatMarkdown'
import ImageLightbox from '@/components/ImageLightbox'
import { useProfile } from '@/components/ProfileContext'
import { getToken } from '@/lib/auth'
import { isExternalSourceHref, sourceHref } from '@/lib/knowledge-source-links'
import type {
  Bean, BeanDraft, BeanComponent, ActionResult, ActionStatus, CoffeaAttachment, WebVerifySource,
} from '@/types'

const BREW_HINTS = [
  '今天用 V60 冲了翡翠庄园瑰夏，15g 粉，225ml，93°C，2:40，甜感很好',
  'C40 #18，千峰庄园帕卡马拉 CM 日晒，15g，225ml，1:15，92°C',
]

const BEAN_GUIDE_HINTS = [
  '新入手：光合烘焙翡翠庄园瑰夏，水洗处理，巴拿马，还没开袋',
  '刚拿到千峰庄园帕卡马拉 CM 日晒，想先建个档案',
]

// 向导模式（AI 新增豆卡 / 记录）的开场引导语——第一句由 AI 说，告诉用户按什么格式描述。
const BEAN_WIZARD_GUIDE = '好的，我来帮你建立豆卡 🫘\n\n告诉我豆子的基本信息就行——烘焙商、豆名、产区、处理法、品种，想附上烘焙日期、购入渠道也可以。可以照下面的例子说：'
const BREW_WIZARD_GUIDE = '好的，来记这杯冲煮 ☕️\n\n把冲煮参数发我就行——豆子、粉量、水量、水温、时间、研磨刻度，有风味感受也可以一起说。可以照下面的例子说：'

function beanComponentHasContent(component: BeanComponent): boolean {
  return Boolean(
    component.origin_name?.trim()
      || component.coffee_source_name?.trim()
      || component.green_bean_merchant_name?.trim()
      || component.green_bean_product_name?.trim()
      || component.process_name?.trim()
      || component.altitude_text?.trim()
      || component.harvest_date_text?.trim()
      || component.share_text?.trim()
      || component.notes?.trim()
      || (component.varietal_names ?? []).some(item => item.trim()),
  )
}

function sanitizeBeanDraft(draft: BeanDraft): BeanDraft {
  return {
    ...draft,
    bean_components: (draft.bean_components ?? []).filter(beanComponentHasContent),
  }
}

// ── Shared sub-components ─────────────────────────────────
function TypingDots() {
  return (
    <div className="flex gap-1 items-center px-4 py-3 bg-white border border-dc-border rounded-2xl rounded-tl-sm w-fit">
      {[0, 1, 2].map(i => (
        <div
          key={i}
          className="w-1.5 h-1.5 rounded-full bg-dc-text-3 animate-bounce"
          style={{ animationDelay: `${i * 0.15}s`, animationDuration: '1.2s' }}
        />
      ))}
    </div>
  )
}

function AiAvatar() {
  return (
    <div className="w-8 h-8 rounded-full bg-dc-accent-light flex-shrink-0 overflow-hidden border border-dc-border">
      <img src="/logo.png" alt="DC" className="w-full h-full object-contain p-0.5" />
    </div>
  )
}

function UserAvatar() {
  // 与侧边栏一致：取账户的 display_name / 邮箱首字符，不硬编码
  const { profile } = useProfile()
  const name = profile?.display_name ?? profile?.email ?? ''
  return (
    <div className="w-8 h-8 rounded-full bg-dc-text-1 flex-shrink-0 flex items-center justify-center text-white text-xs font-bold">
      {name.charAt(0).toUpperCase() || '我'}
    </div>
  )
}

// ── Coffea action result rendering ───────────────────────
const ACTION_LABEL: Record<string, string> = {
  log_brew: '记录冲煮',
  parse_brew: '解析冲煮',
  log_bean: '建立豆卡',
  parse_bean: '解析豆卡',
  kb_answer: '知识库',
  knowledge: '知识库',
  knowledge_answer: '知识库',
  web_verify: '联网核实',
  recommend_params: '建议参数',
  recommend_brew_params: '建议参数',
  compare: '冲煮对比',
  read_bean_card_image: '豆卡识别',
  assess_brew_photo: '冲煮照片',
  adjust_brew_params: '参数调整',
  scale_recipe: '配方换算',
  grinder_conversion: '研磨换算',
  storage_resting_advice: '储存养豆',
  equipment_advice: '器具建议',
  equipment_capture: '记录器具',
  brew_record_parse: '记录冲煮',
  create_or_update_bean_card: '豆卡',
}

function statusMeta(status: ActionStatus) {
  switch (status) {
    case 'done':     return { label: '完成',    cls: 'bg-dc-green-bg text-dc-green border-green-200',  Icon: CheckCircle2 }
    case 'degraded': return { label: '部分完成', cls: 'bg-dc-yellow-bg text-dc-yellow border-yellow-200', Icon: AlertCircle }
    case 'pending':  return { label: '处理中',  cls: 'bg-dc-subtle text-dc-text-2 border-dc-border',    Icon: Clock }
    case 'failed':   return { label: '失败',    cls: 'bg-red-50 text-dc-red border-red-200',           Icon: AlertTriangle }
  }
}

function getSources(output?: Record<string, unknown> | null): WebVerifySource[] {
  const raw = output?.sources
  if (!Array.isArray(raw)) return []
  return raw.filter((s): s is WebVerifySource => typeof s === 'object' && s !== null)
}

// 「正文型」回答（与后端 coffea_executor._ANSWER_TYPES 对应）：其综合正文已并入顶层 reply，
// 卡片只展示来源链接、不再重复正文。其余类型（如待确认引导）的正文不进 reply，仍在卡片显示。
const ANSWER_RESULT_TYPES = new Set([
  'knowledge_answer',
  'web_verify',
  'direct_answer',
  'recommend_brew_params',
  'adjust_brew_params',
  'scale_recipe',
  'grinder_conversion',
  'storage_resting_advice',
  'equipment_advice',
])

function ActionResultCard({ result, replyText }: { result: ActionResult; replyText?: string | null }) {
  const meta = statusMeta(result.status)
  const { Icon } = meta
  // 动作名只显示中文标签；未知类型一律「处理结果」，绝不裸显内部英文动作名
  const label = ACTION_LABEL[result.type] ?? '处理结果'
  const sources = getSources(result.output)
  // 正文型回答已在 reply 里、不在卡片重复；正文已并入 reply（合并多答案）时也用包含判断兜住。
  // 原始 output JSON 不展示给用户。
  const message = result.message?.trim()
  const inReply = !!message && !!replyText && replyText.trim().includes(message)
  const showMessage = !!message && !ANSWER_RESULT_TYPES.has(result.type) && !inReply
  if (!showMessage && sources.length === 0) return null

  return (
    <div className="dc-card overflow-hidden text-sm">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-dc-border bg-dc-subtle/40">
        <span className="font-medium text-dc-text-1">{label}</span>
        <span className={`text-xs px-1.5 py-0.5 rounded border flex items-center gap-1 ${meta.cls}`}>
          <Icon size={11} /> {meta.label}
        </span>
      </div>
      <div className="px-3 py-2.5 space-y-2">
        {showMessage && (
          <div className="text-dc-text-2 leading-relaxed">
            <ChatMarkdown text={message} />
          </div>
        )}

        {sources.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1 text-xs text-dc-text-3">
              <Globe size={11} /> 参考来源
            </div>
            {sources.map((s, i) => {
              const href = sourceHref(s)
              const subtitle = s.url ?? s.excerpt
              const time = s.published_at ?? s.time
              const content = (
                <>
                  <div className="text-dc-text-1 font-medium line-clamp-1">{s.title ?? href ?? '参考来源'}</div>
                  {(subtitle || time) && (
                    <div className="text-xs text-dc-text-3 line-clamp-1">
                      {subtitle}{subtitle && time ? ` · ${time}` : time}
                    </div>
                  )}
                </>
              )
              const className = 'block rounded-lg border border-dc-border px-2.5 py-1.5 hover:border-dc-accent-hi transition-colors'

              if (!href) {
                return <div key={i} className={className}>{content}</div>
              }

              if (isExternalSourceHref(href)) {
                return (
                  <a key={i} href={href} target="_blank" rel="noopener noreferrer" className={className}>
                    {content}
                  </a>
                )
              }

              return (
                <Link key={i} href={href} className={className}>
                  {content}
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

type ResultPatchFn = (patch: Record<string, unknown>, message?: string) => void | Promise<void>

// ── 聊天内豆卡草稿确认（read_bean_card_image 低识别度路径）──
function ChatBeanDraft({
  result,
  onPatch,
}: {
  result: ActionResult
  onPatch: ResultPatchFn
}) {
  const output = result.output ?? {}
  const savedBeanId = typeof output.saved_bean_id === 'string' ? output.saved_bean_id : null
  const [draft, setDraft] = useState<BeanDraft>(() => (output.draft as BeanDraft) ?? {})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // 烘焙商/产地/处理法/品种下拉：吃公共实体目录 ∪ 用户已有值，和表单一致。
  const [suggestions, setSuggestions] = useState<BeanFieldSuggestions>(EMPTY_BEAN_SUGGESTIONS)
  useEffect(() => {
    let cancelled = false
    const token = getToken()
    Promise.all([getBeans({}, token).catch(() => []), getBeanEntityCatalog(token)])
      .then(([beans, catalog]) => { if (!cancelled) setSuggestions(beanFieldSuggestions(beans, catalog)) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  if (output.dismissed === true) {
    return (
      <div className="dc-card px-4 py-3 text-sm text-dc-text-3">
        已忽略这张豆卡草稿
      </div>
    )
  }
  if (savedBeanId) {
    return (
      <div className="dc-card px-4 py-3 flex items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5 text-dc-green">
          <CheckCircle2 size={14} /> 已保存到豆仓
        </span>
        <Link href={`/app/beans/${savedBeanId}`} className="text-dc-accent hover:underline text-xs">
          查看豆卡 →
        </Link>
      </div>
    )
  }

  const confidence = typeof output.confidence === 'number' ? output.confidence : null
  // Instant 后台正在自动确认这张卡：禁用手动按钮，防止同一草稿被保存两次
  const instantLock = output.instant_confirming === true

  async function confirm() {
    if (instantLock) return
    setSaving(true)
    setError('')
    try {
      const rawInput = typeof output.raw_input === 'string' ? output.raw_input : undefined
      const source = beanDraftSource(result.type)
      let res: Awaited<ReturnType<typeof confirmBean>>
      try {
        res = await confirmBean(sanitizeBeanDraft(draft), rawInput, getToken(), source)
      } catch (err) {
        // U2：同名豆卡 → 弹确认，用户选「仍要新建」则显式放行重发（同款新批次）
        if (err instanceof ApiError && err.code === 'bean_duplicate_name') {
          const existing = typeof err.details?.existing_name === 'string' ? err.details.existing_name : '同名豆卡'
          if (!window.confirm(`你已有一张同名豆卡「${existing}」，仍要新建一张吗？（同款新批次可以新建）`)) {
            return
          }
          res = await confirmBean(sanitizeBeanDraft(draft), rawInput, getToken(), source, true)
        } else {
          throw err
        }
      }
      await onPatch({ saved_bean_id: res.bean_id }, '已保存到豆仓。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请稍后重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <BeanDraftCard
      draft={draft}
      confidence={confidence}
      lowConfidenceFields={[]}
      clarification={null}
      error={error}
      saving={saving || instantLock}
      savingLabel={instantLock ? '⚡ Instant 保存中…' : undefined}
      suggestions={suggestions}
      onChange={setDraft}
      onConfirm={confirm}
      onRetry={() => { if (!instantLock && !saving) void onPatch({ dismissed: true }, '已忽略这张豆卡草稿。') }}
      retryLabel="忽略"
    />
  )
}

// ── 聊天内冲煮草稿确认（brew_record_parse 解析出参数后）──
const BREW_TEXT_FIELDS: { key: string; label: string; placeholder: string; kind?: FieldKind }[] = [
  { key: 'grind_setting', label: '研磨刻度', placeholder: '例如：4.8 圈' },
  { key: 'dose_g', label: '粉量 (g)', placeholder: '15', kind: 'number' },
  { key: 'water_ml', label: '水量 (ml)', placeholder: '270', kind: 'number' },
  { key: 'water_temp_c', label: '水温 (°C)', placeholder: '96', kind: 'number' },
  { key: 'ratio', label: '粉水比', placeholder: '1:18' },
  { key: 'time', label: '时间', placeholder: '2:30 或 150（秒）', kind: 'time' },
]

const CUSTOM = '__custom__'
const BREW_METHODS = ['滤杯冲煮', '意式', '法压壶', '爱乐压', '浸泡式', '摩卡壶', '虹吸壶', '冷萃']

// 可搜索下拉（来源：豆仓 / 我的器具 / 公共器具目录，按 label + 别名模糊匹配）+ 自由输入兜底。
// choice 存已选项的 value（豆子是 bean_id、器具是名字）或 CUSTOM；custom 存自由输入文本。
function ComboField({
  label, missing, options, choice, custom, placeholder, onChoice, onCustom,
}: {
  label: string
  missing: boolean
  options: ComboOption[]
  choice: string
  custom: string
  placeholder: string
  onChoice: (v: string) => void
  onCustom: (v: string) => void
}) {
  const isCustom = choice === CUSTOM
  const displayValue = isCustom ? custom : (options.find(o => o.value === choice)?.label ?? '')
  const empty = choice === '' || (isCustom && !custom.trim())
  const highlight = missing && empty
  return (
    <div className="block">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-dc-text-3">
          {label}{highlight && <span className="text-dc-yellow ml-1">待补充</span>}
        </span>
      </div>
      <Combobox
        options={options}
        value={displayValue}
        placeholder={placeholder}
        highlight={highlight}
        onInput={t => { onChoice(CUSTOM); onCustom(t) }}
        onSelect={v => { onChoice(v); onCustom('') }}
      />
    </div>
  )
}

function parseBrewTimeText(text: string): number | undefined {
  const t = text.trim()
  if (!t) return undefined
  const m = t.match(/^(\d+)[:：](\d{1,2})$/)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined
}

function ChatBrewDraft({
  result, linkedBeanId, onPatch,
}: {
  result: ActionResult
  linkedBeanId: string | null
  onPatch: ResultPatchFn
}) {
  const output = result.output ?? {}
  const savedRecordId = typeof output.saved_record_id === 'string' ? output.saved_record_id : null
  const savedRecap = typeof output.saved_recap === 'string' ? output.saved_recap : null
  const savedBeanId = typeof output.saved_bean_id === 'string' ? output.saved_bean_id : null
  const savedBeanName = typeof output.saved_bean_name === 'string' ? output.saved_bean_name : null
  const baseDraft = (output.draft as Record<string, unknown>) ?? {}
  const missing = Array.isArray(output.missing_fields) ? (output.missing_fields as string[]) : []
  const steps = Array.isArray(baseDraft.brew_steps) ? baseDraft.brew_steps : []
  const parsedBeanName = String(baseDraft.bean_name ?? '').trim()
  const parsedBrewMethod = String(baseDraft.brew_method ?? '').trim()
  const parsedDevice = String(baseDraft.device ?? '').trim()
  const parsedGrinder = String(baseDraft.grinder ?? '').trim()
  const parsedFilterMedia = String(baseDraft.filter_media ?? '').trim()
  const parsedWater = String(baseDraft.water ?? '').trim()

  // 下拉数据源：豆仓 + 我的器具 + 公共器具目录；拉取失败回退为纯手输（空选项 + 自定义）
  const [beans, setBeans] = useState<Bean[] | null>(null)
  const [equipment, setEquipment] = useState<EquipmentProfile[] | null>(null)
  const [catalog, setCatalog] = useState<Record<string, EquipmentCatalogItem[]> | null>(null)
  // 补齐新豆的处理法下拉：吃公共实体目录（规范名 + 别名），拉取失败回退纯手输。
  const [processOptions, setProcessOptions] = useState<ComboOption[]>([])
  const resolvedBeanId = typeof output.resolved_bean_id === 'string' ? output.resolved_bean_id : null
  const [beanChoice, setBeanChoice] = useState(parsedBeanName ? CUSTOM : '')
  const [beanCustom, setBeanCustom] = useState(parsedBeanName)
  const [brewMethod, setBrewMethod] = useState(parsedBrewMethod)
  const [device, setDevice] = useState({ choice: parsedDevice ? CUSTOM : '', custom: parsedDevice })
  const [grinder, setGrinder] = useState({ choice: parsedGrinder ? CUSTOM : '', custom: parsedGrinder })
  const [filterMedia, setFilterMedia] = useState({ choice: parsedFilterMedia ? CUSTOM : '', custom: parsedFilterMedia })
  const [water, setWater] = useState({ choice: parsedWater ? CUSTOM : '', custom: parsedWater })
  const [fields, setFields] = useState<Record<string, string>>(() => ({
    grind_setting: String(baseDraft.grind_setting ?? ''),
    dose_g: baseDraft.dose_g != null ? String(baseDraft.dose_g) : '',
    water_ml: baseDraft.water_ml != null ? String(baseDraft.water_ml) : '',
    water_temp_c: baseDraft.water_temp_c != null ? String(baseDraft.water_temp_c) : '',
    ratio: String(baseDraft.ratio ?? ''),
    time: typeof baseDraft.brew_time_seconds === 'number'
      ? `${Math.floor(baseDraft.brew_time_seconds / 60)}:${String(baseDraft.brew_time_seconds % 60).padStart(2, '0')}`
      : String(baseDraft.brew_time ?? ''),
  }))
  // 记一杯「新豆」（豆仓里没有）时，必须现场补齐建豆卡的必填项（烘焙商/产地/处理法），
  // 从冲煮草稿里已解析到的同名字段预填，避免「先提交、后端才报缺字段、又无处可填」的死胡同。
  const [newBean, setNewBean] = useState({
    roaster: typeof baseDraft.roaster === 'string' ? baseDraft.roaster : '',
    origin: typeof baseDraft.origin === 'string' ? baseDraft.origin : '',
    process: typeof baseDraft.process === 'string' ? baseDraft.process : '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const beanInitRef = useRef(false)
  const equipInitRef = useRef(false)
  // 记录用户已手动改过的字段：异步数据到位后的「自动预选」只填没被碰过的，避免覆盖用户刚做的修改
  //（慢网/后端冷启动下，数据晚到几秒会把用户先改的豆子/器具又盖回解析值或默认值）。
  const touchedRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    let cancelled = false
    getBeans({}, getToken())
      .then(list => { if (!cancelled) setBeans(list) })
      .catch(() => { if (!cancelled) setBeans([]) })
    listEquipment()
      .then(list => { if (!cancelled) setEquipment(list) })
      .catch(() => { if (!cancelled) setEquipment([]) })
    getEquipmentCatalog()
      .then(c => { if (!cancelled) setCatalog(c) })
      .catch(() => { if (!cancelled) setCatalog({}) })
    getBeanEntityCatalog(getToken())
      .then(c => { if (!cancelled) setProcessOptions(entityCatalogOptions(c.process)) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  // 豆仓就绪后预选：后端已解析的 resolved_bean_id 优先，其次豆卡页的 linkedBeanId，再次解析名精确同名；
  // 未命中保持自定义预填（后端 post-pass 已把解析名改写成豆卡全名，精确同名通常即可命中）。
  useEffect(() => {
    if (beans === null || beanInitRef.current) return
    beanInitRef.current = true
    if (touchedRef.current.has('bean')) return  // 用户已手动改过豆子，不覆盖
    const preferredId = [resolvedBeanId, linkedBeanId].find(id => id && beans.some(b => b.bean_id === id))
    if (preferredId) {
      setBeanChoice(preferredId)
      return
    }
    const match = parsedBeanName ? findBeanByName(beans, parsedBeanName) : undefined
    if (match) setBeanChoice(match.bean_id)
  }, [beans, resolvedBeanId, linkedBeanId, parsedBeanName])

  // 器具就绪后预选：解析值命中选项（目录 ∪ 我的器具）即选中；解析为空时取各类别默认项。
  // 等器具与目录都到位再预选一次，避免目录后到导致漏选。
  useEffect(() => {
    if (equipment === null || catalog === null || equipInitRef.current) return
    equipInitRef.current = true
    const names = (category: EquipmentCategory) =>
      Array.from(new Set([...(catalog[category] ?? []).map(c => c.name), ...equipment.filter(e => e.category === category).map(e => e.name)]))
    const def = (category: EquipmentCategory) => equipment.find(e => e.category === category && e.is_default)
    const drippers = names('brewer')
    const grinders = names('grinder')
    const filters = names('filter_media')
    const waters = names('water')
    // 各字段的自动预选只在用户没手动改过时生效（touchedRef 守卫），避免覆盖用户刚做的修改。
    if (!touchedRef.current.has('device')) setDevice(cur => {
      if (parsedDevice && drippers.includes(parsedDevice)) return { choice: parsedDevice, custom: '' }
      if (!parsedDevice && def('brewer')?.name) return { choice: def('brewer')!.name, custom: '' }
      return cur
    })
    if (!touchedRef.current.has('grinder')) setGrinder(cur => {
      if (parsedGrinder && grinders.includes(parsedGrinder)) return { choice: parsedGrinder, custom: '' }
      if (!parsedGrinder && def('grinder')?.name) return { choice: def('grinder')!.name, custom: '' }
      return cur
    })
    if (!touchedRef.current.has('filter')) setFilterMedia(cur => {
      if (parsedFilterMedia && filters.includes(parsedFilterMedia)) return { choice: parsedFilterMedia, custom: '' }
      if (!parsedFilterMedia && def('filter_media')?.name) return { choice: def('filter_media')!.name, custom: '' }
      return cur
    })
    if (!touchedRef.current.has('water')) setWater(cur => {
      if (parsedWater && waters.includes(parsedWater)) return { choice: parsedWater, custom: '' }
      if (!parsedWater && def('water')?.name) return { choice: def('water')!.name, custom: '' }
      return cur
    })
  }, [equipment, catalog, parsedDevice, parsedGrinder, parsedFilterMedia, parsedWater])

  if (output.dismissed === true) {
    return (
      <div className="dc-card px-4 py-3 text-sm text-dc-text-3">
        已忽略这条冲煮记录草稿
      </div>
    )
  }
  if (savedRecordId) {
    return (
      <div className="dc-card px-4 py-3 text-sm space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-dc-green">
            <CheckCircle2 size={14} /> 已保存到冲煮记录
          </span>
          <Link href={`/app/records/${savedRecordId}`} className="text-dc-accent hover:underline text-xs">
            查看记录 →
          </Link>
        </div>
        {savedBeanId && (
          <div className="flex items-center justify-between gap-2 text-xs text-dc-text-3">
            <span>已为「{savedBeanName ?? '新豆子'}」建豆卡并关联</span>
            <Link href={`/app/beans/${savedBeanId}`} className="text-dc-accent hover:underline">查看豆卡 →</Link>
          </div>
        )}
        {savedRecap && <p className="text-xs text-dc-text-3 leading-relaxed">{savedRecap}</p>}
      </div>
    )
  }

  const beanOptions = (beans ?? []).map(b => ({ value: b.bean_id, label: b.name }))
  const uniq = (values: (string | null | undefined)[]) => [...new Set(values.filter(Boolean) as string[])]
  // 下拉选项 = 公共器具目录（带别名）∪ 我的器具（去重）；可搜索 + 自由输入兜底。
  const byCategory = (category: EquipmentCategory): ComboOption[] => {
    const catItems = catalog?.[category] ?? []
    const aliasOf = new Map(catItems.map(c => [c.name, c.aliases]))
    return uniq([...catItems.map(c => c.name), ...(equipment ?? []).filter(e => e.category === category).map(e => e.name)])
      .map(v => ({ value: v, label: v, aliases: aliasOf.get(v) }))
  }
  const deviceOptions = byCategory('brewer')
  const grinderOptions = byCategory('grinder')
  const filterOptions = byCategory('filter_media')
  const waterOptions = byCategory('water')

  // 手输豆名且豆仓里没有同名豆 → 需现场补齐豆卡必填项后再建卡
  const customBeanName = beanChoice === CUSTOM ? beanCustom.trim() : ''
  const customUnmatched = !!customBeanName && !findBeanByName(beans ?? [], customBeanName)
  // 新豆的三个必填项齐了才允许保存（豆仓里已有的豆或选了现有豆卡则无需）
  const newBeanReady = !customUnmatched || Boolean(newBean.roaster.trim() && newBean.origin.trim() && newBean.process.trim())
  // Instant 后台正在自动确认这张卡：禁用手动按钮，防止同一草稿被保存两次
  const instantLock = output.instant_confirming === true

  async function confirm() {
    if (instantLock) return
    setSaving(true)
    setError('')
    try {
      const token = getToken()
      const rawInput = typeof output.raw_input === 'string' ? output.raw_input : undefined

      // 1) 确保一张豆卡（每条冲煮记录必须关联豆卡）：选现有 → 同名匹配 → 否则自动建一张最简卡。
      let beanCardId: string | undefined
      let beanName: string | undefined
      let createdBeanId: string | undefined
      if (beanChoice && beanChoice !== CUSTOM) {
        beanCardId = beanChoice
        beanName = (beans ?? []).find(b => b.bean_id === beanChoice)?.name
      } else {
        const typedName = customBeanName || (typeof baseDraft.bean_name === 'string' ? baseDraft.bean_name.trim() : '')
        beanName = typedName || undefined
        const match = typedName ? findBeanByName(beans ?? [], typedName) : undefined
        if (match) {
          beanCardId = match.bean_id
        } else {
          // 无匹配豆卡 → 用用户现场补齐的必填项（烘焙商/产地/处理法）建档，保证后端不会因缺字段打回。
          const draftBean: BeanDraft = {
            name: typedName || undefined,
            roaster_name: newBean.roaster.trim() || undefined,
            bean_components: [{
              origin_name: newBean.origin.trim() || undefined,
              process_name: newBean.process.trim() || undefined,
              varietal_names: typeof baseDraft.varietal === 'string' ? [baseDraft.varietal] : [],
            }],
          }
          try {
            const created = await confirmBean(sanitizeBeanDraft(draftBean), rawInput, token)
            beanCardId = created.bean_id
            createdBeanId = created.bean_id
          } catch (err) {
            // U4：撞同名已有卡 → 静默复用它继续记录（用户目的是记冲煮，不为建卡打断）
            if (err instanceof ApiError && err.code === 'bean_duplicate_name'
              && typeof err.details?.existing_bean_id === 'string') {
              beanCardId = err.details.existing_bean_id
            } else {
              throw err
            }
          }
        }
      }

      const numeric = (text: string) => {
        const n = Number(text.trim())
        return text.trim() && Number.isFinite(n) && n > 0 ? n : undefined
      }
      const deviceValue = device.choice === CUSTOM ? device.custom.trim() : device.choice
      const grinderValue = grinder.choice === CUSTOM ? grinder.custom.trim() : grinder.choice
      const filterValue = filterMedia.choice === CUSTOM ? filterMedia.custom.trim() : filterMedia.choice
      const waterValue = water.choice === CUSTOM ? water.custom.trim() : water.choice
      // 2) 在解析草稿基础上合并用户编辑（注水步骤等其余字段原样保留）
      const merged: Record<string, unknown> = {
        ...baseDraft,
        bean_name: beanName,
        brew_method: brewMethod || undefined,
        device: deviceValue || undefined,
        grinder: grinderValue || undefined,
        grind_setting: fields.grind_setting.trim() || undefined,
        filter_media: filterValue || undefined,
        water: waterValue || undefined,
        dose_g: numeric(fields.dose_g),
        water_ml: numeric(fields.water_ml),
        water_temp_c: numeric(fields.water_temp_c),
        ratio: fields.ratio.trim() || undefined,
        brew_time_seconds: parseBrewTimeText(fields.time),
      }
      const res = await confirmBrew(merged, rawInput, beanCardId, token)
      await onPatch({
        saved_record_id: res.brew_id,
        saved_recap: res.recap,
        ...(createdBeanId ? { saved_bean_id: createdBeanId, saved_bean_name: beanName } : {}),
      }, '已保存到冲煮记录。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请稍后重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="dc-card overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-dc-border">
        <span className="text-sm font-semibold text-dc-text-1">冲煮记录草稿</span>
        {steps.length > 0 && (
          <span className="text-xs text-dc-text-3">已解析 {steps.length} 段注水</span>
        )}
      </div>
      <div className="p-4 grid sm:grid-cols-2 gap-3">
        <div>
          <ComboField
            label="豆子"
            missing={missing.includes('bean_name')}
            options={beanOptions}
            choice={beanChoice}
            custom={beanCustom}
            placeholder="例如：千峰庄园帕卡马拉"
            onChoice={v => { touchedRef.current.add('bean'); setBeanChoice(v) }}
            onCustom={v => { touchedRef.current.add('bean'); setBeanCustom(v) }}
          />
          {customUnmatched && (
            <div className="mt-2 rounded-lg border border-dc-border bg-dc-subtle/50 p-3 space-y-2">
              <p className="text-xs text-dc-text-3">豆仓里还没有这支豆，保存时会为它建一张豆卡。请补齐豆卡必填信息：</p>
              <label className="block">
                <span className="text-xs text-dc-text-3 mb-1 block">烘焙商 <span className="text-dc-red">*</span></span>
                <input
                  value={newBean.roaster}
                  onChange={e => setNewBean(c => ({ ...c, roaster: e.target.value }))}
                  placeholder="例如：光合作用"
                  className="dc-input text-sm py-1.5"
                />
              </label>
              <label className="block">
                <span className="text-xs text-dc-text-3 mb-1 block">产地 <span className="text-dc-red">*</span></span>
                <input
                  value={newBean.origin}
                  onChange={e => setNewBean(c => ({ ...c, origin: e.target.value }))}
                  placeholder="例如：埃塞俄比亚耶加雪菲"
                  className="dc-input text-sm py-1.5"
                />
              </label>
              <div className="block">
                <span className="text-xs text-dc-text-3 mb-1 block">处理法 <span className="text-dc-red">*</span></span>
                <Combobox
                  options={processOptions}
                  value={newBean.process}
                  placeholder="输入或选择处理法"
                  onInput={v => setNewBean(c => ({ ...c, process: v }))}
                  onSelect={v => setNewBean(c => ({ ...c, process: v }))}
                />
              </div>
            </div>
          )}
        </div>
        <label className="block">
          <span className="text-xs text-dc-text-3 mb-1 block">冲煮方式</span>
          <select
            value={brewMethod}
            onChange={e => setBrewMethod(e.target.value)}
            className="dc-input text-sm py-1.5"
          >
            <option value="">未选择</option>
            {BREW_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <ComboField
          label="滤杯"
          missing={missing.includes('device')}
          options={deviceOptions}
          choice={device.choice}
          custom={device.custom}
          placeholder="例如：V60"
          onChoice={v => { touchedRef.current.add('device'); setDevice(cur => ({ ...cur, choice: v })) }}
          onCustom={v => { touchedRef.current.add('device'); setDevice(cur => ({ ...cur, custom: v })) }}
        />
        <ComboField
          label="磨豆机"
          missing={missing.includes('grinder')}
          options={grinderOptions}
          choice={grinder.choice}
          custom={grinder.custom}
          placeholder="例如：ZP6S"
          onChoice={v => { touchedRef.current.add('grinder'); setGrinder(cur => ({ ...cur, choice: v })) }}
          onCustom={v => { touchedRef.current.add('grinder'); setGrinder(cur => ({ ...cur, custom: v })) }}
        />
        <ComboField
          label="过滤介质"
          missing={missing.includes('filter_media')}
          options={filterOptions}
          choice={filterMedia.choice}
          custom={filterMedia.custom}
          placeholder="例如：纸滤"
          onChoice={v => { touchedRef.current.add('filter'); setFilterMedia(cur => ({ ...cur, choice: v })) }}
          onCustom={v => { touchedRef.current.add('filter'); setFilterMedia(cur => ({ ...cur, custom: v })) }}
        />
        <ComboField
          label="用水"
          missing={missing.includes('water')}
          options={waterOptions}
          choice={water.choice}
          custom={water.custom}
          placeholder="例如：农夫山泉"
          onChoice={v => { touchedRef.current.add('water'); setWater(cur => ({ ...cur, choice: v })) }}
          onCustom={v => { touchedRef.current.add('water'); setWater(cur => ({ ...cur, custom: v })) }}
        />
        {BREW_TEXT_FIELDS.map(({ key, label, placeholder, kind }) => {
          const isMissing = (key === 'time' ? missing.includes('brew_time_seconds') : missing.includes(key))
            && !fields[key].trim()
          const warning = softValidate(kind, fields[key])
          return (
            <label key={key} className="block">
              <span className="text-xs text-dc-text-3 mb-1 block">
                {label}{isMissing && <span className="text-dc-yellow ml-1">待补充</span>}
              </span>
              <input
                value={fields[key]}
                onChange={e => setFields(cur => ({ ...cur, [key]: e.target.value }))}
                placeholder={placeholder}
                className={`dc-input text-sm py-1.5 ${isMissing ? 'border-dc-yellow bg-dc-yellow-bg/50' : warning ? 'border-dc-yellow' : ''}`}
              />
              {warning && <p className="text-xs text-dc-yellow mt-1">{warning}</p>}
            </label>
          )
        })}
      </div>
      {error && (
        <div className="px-4 py-2 bg-red-50 border-t border-red-100 text-xs text-dc-red">{error}</div>
      )}
      <div className="px-4 py-3 border-t border-dc-border flex gap-2">
        <button
          onClick={confirm}
          disabled={saving || instantLock || !newBeanReady}
          className="btn-primary text-sm py-2 flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {instantLock ? '⚡ Instant 保存中…' : saving ? '保存中…' : !newBeanReady ? '补齐豆卡必填项后保存' : '确认保存'}
        </button>
        <button
          onClick={() => { if (!instantLock && !saving) void onPatch({ dismissed: true }, '已忽略这条冲煮记录草稿。') }}
          disabled={instantLock || saving}
          className="btn-secondary text-sm py-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          忽略
        </button>
      </div>
    </div>
  )
}

type EquipmentDraftItem = {
  category: EquipmentCategory
  name: string
  notes?: string | null
}

function isEquipmentCategory(value: unknown): value is EquipmentCategory {
  return value === 'brewer' || value === 'grinder' || value === 'filter_media' || value === 'water'
}

function normalizeEquipmentDraftItems(raw: unknown): EquipmentDraftItem[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const items: EquipmentDraftItem[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const obj = row as Record<string, unknown>
    const category = obj.category
    const name = typeof obj.name === 'string' ? obj.name.trim() : ''
    if (!isEquipmentCategory(category) || !name) continue
    const key = `${category}:${name.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    items.push({
      category,
      name,
      notes: typeof obj.notes === 'string' ? obj.notes : '',
    })
  }
  return items
}

function ChatEquipmentDraft({
  result,
  onPatch,
}: {
  result: ActionResult
  onPatch: ResultPatchFn
}) {
  const output = result.output ?? {}
  const [items, setItems] = useState<EquipmentDraftItem[]>(() => normalizeEquipmentDraftItems(output.items))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  if (output.dismissed === true) {
    return (
      <div className="dc-card px-4 py-3 text-sm text-dc-text-3">
        已忽略这组器具草稿
      </div>
    )
  }
  if (output.saved === true) {
    const savedCount = typeof output.saved_count === 'number' ? output.saved_count : items.length
    return (
      <div className="dc-card px-4 py-3 flex items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5 text-dc-green">
          <CheckCircle2 size={14} /> 已保存 {savedCount} 件器具
        </span>
        <Link href="/app/equipment" className="text-dc-accent hover:underline text-xs">
          查看器具 →
        </Link>
      </div>
    )
  }
  if (items.length === 0) return null

  function updateItem(index: number, patch: Partial<EquipmentDraftItem>) {
    setItems(cur => cur.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  async function confirm() {
    const validItems = items
      .map(item => ({ ...item, name: item.name.trim(), notes: item.notes?.trim() ?? '' }))
      .filter(item => item.name)
    if (validItems.length === 0) return
    setSaving(true)
    setError('')
    try {
      for (const item of validItems) {
        await createEquipment({
          category: item.category,
          name: item.name,
          notes: item.notes || undefined,
        })
      }
      await onPatch({ saved: true, saved_count: validItems.length }, `已保存 ${validItems.length} 件器具。`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请稍后重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="dc-card overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-dc-border">
        <span className="text-sm font-semibold text-dc-text-1">器具草稿</span>
        <span className="text-xs text-dc-text-3">{items.length} 件</span>
      </div>
      <div className="p-4 space-y-3">
        {items.map((item, index) => (
          <div key={`${item.category}:${index}`} className="grid sm:grid-cols-[130px,1fr] gap-2">
            <select
              value={item.category}
              onChange={e => updateItem(index, { category: e.target.value as EquipmentCategory })}
              className="dc-input text-sm py-1.5"
            >
              {(Object.keys(EQUIPMENT_CATEGORY_LABEL) as EquipmentCategory[]).map(category => (
                <option key={category} value={category}>{EQUIPMENT_CATEGORY_LABEL[category]}</option>
              ))}
            </select>
            <div className="flex gap-2">
              <input
                value={item.name}
                onChange={e => updateItem(index, { name: e.target.value })}
                className="dc-input text-sm py-1.5 flex-1"
                placeholder="器具名称"
              />
              <button
                type="button"
                onClick={() => setItems(cur => cur.filter((_, i) => i !== index))}
                className="btn-secondary text-sm px-3 py-1.5"
              >
                移除
              </button>
            </div>
            <div className="hidden sm:block" />
            <input
              value={item.notes ?? ''}
              onChange={e => updateItem(index, { notes: e.target.value })}
              className="dc-input text-sm py-1.5"
              placeholder="备注，可选"
            />
          </div>
        ))}
      </div>
      {error && (
        <div className="px-4 py-2 bg-red-50 border-t border-red-100 text-xs text-dc-red">{error}</div>
      )}
      <div className="px-4 py-3 border-t border-dc-border flex gap-2">
        <button
          onClick={confirm}
          disabled={saving || items.every(item => !item.name.trim())}
          className="btn-primary text-sm py-2 flex-1 disabled:opacity-50"
        >
          {saving ? '保存中…' : '确认保存'}
        </button>
        <button onClick={() => void onPatch({ dismissed: true }, '已忽略这组器具草稿。')} className="btn-secondary text-sm py-2">忽略</button>
      </div>
    </div>
  )
}

// 自动录入成功的简洁结果卡（消息正文已说明，卡片只给入口）
function AutoSavedBeanCard({ beanId }: { beanId: string }) {
  return (
    <div className="dc-card px-4 py-3 flex items-center justify-between gap-2 text-sm">
      <span className="flex items-center gap-1.5 text-dc-green">
        <CheckCircle2 size={14} /> 已录入豆仓
      </span>
      <Link href={`/app/beans/${beanId}`} className="text-dc-accent hover:underline text-xs">
        查看豆卡 →
      </Link>
    </div>
  )
}

// 追问卡（追问体系）：一句提示 + 快捷回复。带 message 的回复调 send 发出去；message 为空则本地关闭。
function BrewRecordOffer({ result, onSend }: { result: ActionResult; onSend: (text: string) => void }) {
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null
  const output = (result.output ?? {}) as { prompt?: string; replies?: { label?: string; message?: string | null }[] }
  const prompt = output.prompt ?? '要顺手记录一次冲煮吗？'
  const replies = Array.isArray(output.replies) ? output.replies : []
  return (
    <div className="dc-card px-4 py-3 text-sm">
      <p className="text-dc-text-2 mb-2.5">{prompt}</p>
      <div className="flex flex-wrap gap-2">
        {replies.map((rep, i) => (
          <button
            key={i}
            onClick={() => { if (rep.message) onSend(rep.message); else setDismissed(true) }}
            className={
              rep.message
                ? 'btn-primary text-xs px-3.5 py-1.5'
                : 'text-xs px-3.5 py-1.5 rounded-full border border-dc-border text-dc-text-2 hover:border-dc-accent-hi bg-white'
            }
          >
            {rep.label ?? '好的'}
          </button>
        ))}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────
// Coffea 真实对话线程（通用聊天 + 冲煮记录）
// ─────────────────────────────────────────────────────────
interface ChatTurn {
  role: 'user' | 'assistant' | 'system'  // system = 本地指令反馈条（不发服务端、不持久化）
  text?: string | null
  images?: string[]          // data URL 预览
  results?: ActionResult[]
  refs?: ChatRef[]           // 用户 @ 引用的胶囊（随消息展示在气泡内）
  pending?: boolean
  error?: string
  quota?: boolean            // 402 ai_quota_exceeded：展示升级引导而非报错红条
  at?: number                // epoch ms；微信式居中时间戳用（旧持久化数据可能没有）
}

// @ 引用胶囊：type 决定图标；id 只在发送前的输入框 chips 里需要（气泡回放只有 type+label）
interface ChatRef {
  type: 'bean' | 'brew' | 'gear'
  label: string
  id?: string
}

// 单条消息的 @ 引用上限（与后端 _MAX_REFERENCES 一致，两端同步防静默截断）
const MAX_CHAT_REFS = 6

// / 指令清单（原型定义的三条）
const CHAT_COMMANDS = [
  { cmd: '/instant', desc: '跳过卡片草稿确认，直接创建' },
  { cmd: '/clear', desc: '清空当前页面的聊天记录（仅本机）' },
  { cmd: '/showhistory', desc: '调取聊天记录，可加条数或日期（如 5 / 20260628）' },
] as const

const REF_TABS = [
  { key: 'bean', label: '咖啡豆', btnLabel: '豆仓' },
  { key: 'brew', label: '冲煮记录', btnLabel: '冲煮' },
  { key: 'gear', label: '器具', btnLabel: '器具' },
] as const
type RefTab = (typeof REF_TABS)[number]['key']

// 引用菜单里的一行（三类统一形态）
interface RefItem { type: RefTab; id: string; label: string; meta: string }

function RefTypeIcon({ type, size = 13 }: { type: ChatRef['type']; size?: number }) {
  if (type === 'bean') return <BeanJar size={size} />
  if (type === 'brew') return <DripperDrop size={size} />
  return <Kettle size={size} />
}

// 豆卡草稿的保存来源：手动确认与 Instant 自动确认共用同一映射——
// 别再各写一遍三元（0.46.1 曾因两处各写而漂移出 source 记错的 bug）。
// 向导开场引导 turn（客户端合成、不入服务端会话）：初次进入与 /clear 重置共用同一构造
function wizardSeedTurns(isBean: boolean): ChatTurn[] {
  return [{ role: 'assistant', text: isBean ? BEAN_WIZARD_GUIDE : BREW_WIZARD_GUIDE, at: Date.now() }]
}

function beanDraftSource(resultType: string): 'text' | 'image' {
  return resultType === 'create_or_update_bean_card' ? 'text' : 'image'
}

// 微信式时间格式：今天 HH:mm；昨天；今年 M月D日；更早带年份
function formatChatTime(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  if (d.toDateString() === now.toDateString()) return hm
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
}

const TIME_GAP_MS = 5 * 60 * 1000  // 与上一条带时间消息间隔超 5 分钟才显示（仿微信）

function TimeDivider({ at }: { at: number }) {
  return (
    <div className="flex justify-center">
      <span className="text-[11px] text-dc-text-3 bg-dc-subtle px-2.5 py-1 rounded-full">
        {formatChatTime(at)}
      </span>
    </div>
  )
}

function dataUrlMime(d: string): string | undefined {
  return d.match(/^data:([^;]+);/)?.[1]
}

// 历史会话持久化：按用户 id 各存一份（localStorage，本机，离线兜底）。
// 图片不进 localStorage（体积大）：图片走服务端图床，历史回看时由服务端 URL 提供。
const CHAT_STORE_VERSION = 1
const MAX_STORED_TURNS = 60

// 历史窗口化渲染：首屏只画最近 N 条（约 10 轮对话），往上滚/点按钮再逐段展开更早的。
// 数据仍一次取回（服务端最多 80 条，纯文本不大），慢的是一次性渲染大量 markdown 气泡。
const INITIAL_VISIBLE_MSGS = 20
const OLDER_BATCH_MSGS = 40

function chatStorageKey(userId: string): string {
  return `dc_chat_${userId}`
}

// 从本地 token 直接解出用户 id（dev token 取第二段；Supabase JWT 解 payload.sub，
// 不做签名校验——只用来选本地缓存的 key，鉴权仍由后端负责）。
// 这样缓存秒开不必等 /me 返回：进聊天页当帧即可画出上次的对话。
function uidFromToken(token: string | null): string | null {
  if (!token) return null
  if (token.startsWith('dev:')) return token.split(':')[1] || null
  const parts = token.split('.')
  if (parts.length < 2) return null
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: unknown }
    return typeof payload.sub === 'string' && payload.sub ? payload.sub : null
  } catch {
    return null
  }
}

function persistTurns(key: string, sessionId: string | null, turns: ChatTurn[]) {
  try {
    // instant_confirming 是进行中的本地锁：落盘后若中断（关页/崩溃），缓存恢复时
    // 无人解锁，卡片按钮会永久禁用。持久化前剥掉——绝大多数轮次没有锁，
    // 先整体判一次，稳态下不为每条 turn/results 重建对象。
    const hasLock = turns.some(t => t.results?.some(r => r.output?.instant_confirming))
    const slim = turns
      .filter(t => !t.pending && t.role !== 'system') // system = 本地指令反馈，瞬时性提示不持久
      .slice(-MAX_STORED_TURNS)
      .map(({ images: _images, ...rest }) => (!hasLock ? rest : {
        ...rest,
        results: rest.results?.map(r => {
          if (!r.output?.instant_confirming) return r
          const { instant_confirming: _lock, ...output } = r.output
          return { ...r, output }
        }),
      }))
    localStorage.setItem(key, JSON.stringify({ v: CHAT_STORE_VERSION, sessionId, turns: slim }))
  } catch { /* 存储满 / 隐私模式：静默放弃持久化 */ }
}

function CoffeaChat({ newMode, linkedBeanId, linkedBrewId }: { newMode: string | null; linkedBeanId: string | null; linkedBrewId: string | null }) {
  // 向导入口：记录（?new=1）/ 豆卡（?new=bean）。向导不载历史、AI 先开口，但对话仍并入同一条会话。
  const isBrew = newMode === '1'
  const isBean = newMode === 'bean'
  const isWizard = isBrew || isBean
  const { profile } = useProfile()
  const [messages, setMessages] = useState<ChatTurn[]>([])
  const [input, setInput] = useState('')
  const [pendingImages, setPendingImages] = useState<string[]>([])
  const [preparingImages, setPreparingImages] = useState(false)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)  // 点击放大查看的聊天图片
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  // 历史窗口：只渲染最近 visibleCount 条,更早的滚到顶/点按钮再展开
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_MSGS)
  const msgsRef = useRef<HTMLDivElement>(null)
  const chatRootRef = useRef<HTMLDivElement>(null)
  // 手机键盘弹出时聊天根容器应钉住的高度（px）；null = 键盘未弹出，用默认 h-full。
  const [pinnedHeight, setPinnedHeight] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  // restoredRef 置 true 后才开始写盘，避免「先用空数组覆盖了已存的历史」
  const restoredRef = useRef(false)
  // messages 的同步镜像：异步流程（Instant 自动确认）里读「此刻」的最新状态用，
  // 避免闭包里的旧快照看不到用户刚点的「忽略/保存」。
  const messagesLiveRef = useRef<ChatTurn[]>([])
  useEffect(() => { messagesLiveRef.current = messages }, [messages])
  // 加载竞态护栏：服务端会话是否已成功返回 / 是否已用本地缓存先画 / 用户是否已开始交互
  const serverOkRef = useRef(false)
  const cachePaintedRef = useRef(false)
  const interactedRef = useRef(false)

  // ── @ 引用 / 指令输入区状态 ──────────────────────────────
  const [chips, setChips] = useState<ChatRef[]>([])
  const [menu, setMenu] = useState<null | 'slash' | 'ref'>(null)
  const [refTab, setRefTab] = useState<RefTab>('bean')
  const [refFromIcon, setRefFromIcon] = useState(false) // 工具栏按钮打开（不吃文本里的 @query）
  const [hi, setHi] = useState(0)                       // 菜单键盘高亮索引
  const [instantMode, setInstantMode] = useState(false) // /instant：跳过草稿确认直接创建
  // 引用菜单数据：三类列表懒加载（首次打开时拉），失败可重试
  const [refData, setRefData] = useState<{ bean: RefItem[]; brew: RefItem[]; gear: RefItem[] } | null>(null)
  const [refLoading, setRefLoading] = useState(false)
  const refLoadedRef = useRef(false)

  // 用户显式设置的值（null = 本会话未操作过）：迟到的 localStorage 读取不得覆盖它。
  // 存显式值而非布尔标志——补写分支直接用 ref 里的值，不必读渲染闭包里可能过期的 instantMode。
  const userSetInstantRef = useRef<boolean | null>(null)
  function setInstant(on: boolean) {
    userSetInstantRef.current = on
    setInstantMode(on)
    if (!instantKey) return
    try { localStorage.setItem(instantKey, on ? '1' : '0') } catch { /* 忽略 */ }
  }

  async function loadRefData() {
    if (refLoadedRef.current || refLoading) return
    setRefLoading(true)
    try {
      const token = getToken()
      const [beansList, records, equipment] = await Promise.all([
        getBeans({}, token),
        getRecords({ page_size: 50 }, token),
        listEquipment(),
      ])
      const brewDate = formatShortDate
      setRefData({
        bean: beansList.map(b => ({
          type: 'bean' as const,
          id: b.bean_id,
          label: b.name,
          meta: [b.process, b.roaster, b.roast_date_text ? `烘焙 ${b.roast_date_text}` : null].filter(Boolean).join(' · '),
        })),
        brew: records.map(r => ({
          type: 'brew' as const,
          id: r.id,
          label: `${brewDate(r.created_at)} ${r.bean_name ?? '未命名记录'}`,
          meta: [r.device, r.ratio, r.water_temp_c != null ? `${r.water_temp_c}°C` : null, r.brew_time]
            .filter(Boolean).join(' · '),
        })),
        gear: equipment.map(e => ({
          type: 'gear' as const,
          id: e.id,
          label: e.name,
          meta: EQUIPMENT_CATEGORY_LABEL[e.category] ?? e.category,
        })),
      })
      refLoadedRef.current = true
    } catch { /* 打开菜单时显示重试 */ } finally {
      setRefLoading(false)
    }
  }

  // 「问 AI」入口（冲煮详情 ?brew=<id>）：预置一个冲煮引用胶囊，与手动 @ 完全同构，可删。
  // 不用 ref 挡重入（StrictMode 双跑会连第二次一起挡掉）：setChips 里按 id 判重即幂等。
  useEffect(() => {
    if (!linkedBrewId || isWizard) return
    let cancelled = false
    getRecord(linkedBrewId, getToken())
      .then(r => {
        if (cancelled || !r) return
        const date = formatShortDate(r.created_at)
        setChips(cur => (cur.some(c => c.id === r.id) || cur.length >= MAX_CHAT_REFS ? cur : [
          ...cur, { type: 'brew', id: r.id, label: `${date} ${r.bean_name ?? '未命名记录'}` },
        ]))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [linkedBrewId, isWizard])

  // 缓存 key 优先从本地 token 解 uid（同步可得，不等 /me），profile 仅作兜底
  const [tokenUid, setTokenUid] = useState<string | null>(null)
  useEffect(() => { setTokenUid(uidFromToken(getToken())) }, [])

  // 手机键盘弹出/收起时同步聊天容器高度：iOS 键盘不收缩布局视口，而是把整页
  //（连输入框一起）顶出可见区、任由手指拖动。对策：键盘打开时把根容器高度钉到
  // 键盘上方的可见高度、并把页面滚动锁回顶部；输入框因此始终贴在键盘上方不动。
  // 桌面 / Android（interactive-widget 已收缩视口）下高度差近乎为零，不会触发。
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => {
      const keyboardOpen = window.innerHeight - vv.height > 80
      if (!keyboardOpen) {
        setPinnedHeight(null)
        return
      }
      window.scrollTo(0, 0)
      const top = chatRootRef.current?.getBoundingClientRect().top ?? 0
      setPinnedHeight(Math.max(240, vv.height - top))
      // 高度骤减会把最后一条消息裁掉；原本就停在底部附近时自动跟到底。
      const el = msgsRef.current
      if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
        requestAnimationFrame(() => { el.scrollTop = el.scrollHeight })
      }
    }
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])
  const cacheUid = tokenUid ?? profile?.id ?? null
  const storageKey = cacheUid ? chatStorageKey(cacheUid) : null
  // Instant 是「直接落库」的行为开关，按用户分 key（对齐 dc_chat_<uid> 惯例）：
  // 共用浏览器切账号时不把 A 开的模式带给 B。
  const instantKey = cacheUid ? `dc_instant_${cacheUid}` : null
  useEffect(() => {
    if (!instantKey) return
    try {
      if (userSetInstantRef.current !== null) {
        // key 就绪前用户已显式设置：把显式值补写进盘，而不是用盘上的旧值覆盖它
        localStorage.setItem(instantKey, userSetInstantRef.current ? '1' : '0')
        return
      }
      let stored = localStorage.getItem(instantKey)
      if (stored === null) {
        // 0.46.1 及以前用全局 key：迁移到按用户分 key，避免存量用户升级后开关静默关闭
        stored = localStorage.getItem('dc_instant_mode')
        if (stored !== null) {
          localStorage.setItem(instantKey, stored)
          localStorage.removeItem('dc_instant_mode')
        }
      }
      setInstantMode(stored === '1')
    } catch { /* 隐私模式忽略 */ }
  }, [instantKey])

  // 挂载即拉服务端那条永久对话（不等 profile——与账户加载并行，砍掉一截串行等待）。
  // 服务端为唯一真相（跨设备同步）；不可达时由下面的缓存 effect 回退本地。
  // 向导模式（记录 / 建豆卡）例外：不载历史，只 seed 一条 AI 引导语（客户端合成、不入服务端会话）；
  // 仍取回 sessionId 让本轮发送追加进同一条会话，事后在通用「Deepcoffee AI」里翻得到。
  useEffect(() => {
    // 防重入挡板只在「真正完成」后置位：dev 的 StrictMode 会双跑 effect 并取消第一次的
    // 异步请求，若一进来就置位，第二次挂载会被挡住导致历史永远加载不出来。
    if (restoredRef.current) return
    if (isWizard) {
      restoredRef.current = true
      setMessages(wizardSeedTurns(isBean))
      getCoffeaSession(getToken())
        .then(server => { if (server) setSessionId(server.session_id) })
        .catch(() => {})
      return
    }
    let cancelled = false
    ;(async () => {
      const server = await getCoffeaSession(getToken())
      if (cancelled) return
      restoredRef.current = true
      if (server) {
        serverOkRef.current = true
        setSessionId(server.session_id)
        // 用户已抢先开聊（缓存秒开后发了消息）就别覆盖正在进行的对话了,
        // 本地与服务端下轮发送后自然合流（发送走同一条服务端会话）。
        if (server.turns.length > 0 && !interactedRef.current) {
          // 服务端是真相（跨设备）：文字 / 结果 / 图片 URL 都来自服务端。
          setMessages(server.turns.map(t => ({
            role: t.role,
            text: t.text ?? undefined,
            results: t.results,
            at: t.at ?? undefined,
            images: t.images ?? undefined,
            refs: t.refs && t.refs.length > 0
              ? t.refs.filter((r): r is { type: ChatRef['type']; label: string } =>
                  r.type === 'bean' || r.type === 'brew' || r.type === 'gear')
              : undefined,
          })))
        }
      }
    })()
    return () => { cancelled = true }
  }, [isWizard, isBean])

  // 本地缓存秒开：profile 一到（缓存按用户分 key）就先画上次的对话，服务端返回后覆盖对齐。
  // 服务端已先一步成功返回则跳过；也承担「服务端不可达」的离线回退。
  useEffect(() => {
    if (!storageKey || isWizard || cachePaintedRef.current) return
    if (serverOkRef.current || interactedRef.current) return
    cachePaintedRef.current = true
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) return
      const saved = JSON.parse(raw) as { v?: number; sessionId?: string | null; turns?: ChatTurn[] }
      if (saved.v === CHAT_STORE_VERSION && Array.isArray(saved.turns) && saved.turns.length > 0) {
        setMessages(cur => (cur.length > 0 ? cur : saved.turns!))
        setSessionId(cur => cur ?? saved.sessionId ?? null)
      }
    } catch { /* 损坏数据直接忽略 */ }
  }, [storageKey, isWizard])

  // 每次消息变化落盘（本地缓存，离线用；服务端才是真相）
  useEffect(() => {
    if (!storageKey || !restoredRef.current) return
    if (messages.some(m => m.role === 'user')) persistTurns(storageKey, sessionId, messages)
  }, [messages, sessionId, storageKey])

  const hasUserTurn = messages.some(m => m.role === 'user')
  const hints = isBean ? BEAN_GUIDE_HINTS : isBrew ? BREW_HINTS : mockSuggestions

  // 历史窗口：只渲染最近 visibleCount 条；隐藏条数>0 时顶部给「查看更早」入口 + 滚到顶自动展开
  const hiddenCount = Math.max(0, messages.length - visibleCount)
  const visibleMessages = hiddenCount > 0 ? messages.slice(hiddenCount) : messages
  // 只有「向上」滚近顶才自动展开：初始/新消息的平滑滚底动画从 0 起步会路过顶部区间，
  // 不加方向判断会把整段历史误展开。
  const lastScrollTopRef = useRef(0)
  // 展开更早消息时锚定视口：记录展开前内容高度，DOM 更新后把差值补回 scrollTop，画面不跳
  const prevScrollHeightRef = useRef<number | null>(null)
  function revealOlder() {
    if (hiddenCount <= 0 || prevScrollHeightRef.current != null) return
    prevScrollHeightRef.current = msgsRef.current?.scrollHeight ?? null
    setVisibleCount(c => c + OLDER_BATCH_MSGS)
  }
  useLayoutEffect(() => {
    const el = msgsRef.current
    if (el && prevScrollHeightRef.current != null) {
      el.scrollTop += el.scrollHeight - prevScrollHeightRef.current
      prevScrollHeightRef.current = null
    }
  }, [visibleCount])

  useEffect(() => {
    msgsRef.current?.scrollTo({ top: msgsRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  // 输入框随内容自动撑高：先归零再按 scrollHeight 设高（发送清空后自动缩回单行；到 max-h 后内部滚动）
  useEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${ta.scrollHeight}px`
  }, [input])

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return
    setPreparingImages(true)
    try {
      const urls = await Promise.all(Array.from(files).map(f => compressImage(f)))
      setPendingImages(cur => [...cur, ...urls])
    } finally {
      setPreparingImages(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  // ── @ 引用 / 指令菜单交互 ──────────────────────────────
  // 打字路径的过滤词：@ 菜单取最后一个 @ 之后的文字；/ 菜单取 / 之后的文字
  function menuQuery(): string {
    if (menu === 'slash') return input.slice(1).trim().toLowerCase()
    if (menu === 'ref' && !refFromIcon) {
      const i = input.lastIndexOf('@')
      return i >= 0 ? input.slice(i + 1).trim().toLowerCase() : ''
    }
    return ''
  }

  function filteredCommands() {
    const q = menuQuery()
    return CHAT_COMMANDS.filter(c => !q || c.cmd.slice(1).toLowerCase().startsWith(q) || c.desc.toLowerCase().includes(q))
  }

  function filteredRefs(): RefItem[] {
    const q = menuQuery()
    const list = refData?.[refTab] ?? []
    return list.filter(r => !q || r.label.toLowerCase().includes(q) || r.meta.toLowerCase().includes(q))
  }

  // 勾选/取消一条引用（多选，菜单保持打开）；打字路径选中后把文本里的 @query 截掉。
  // 上限与后端一致（超出后端会丢弃，前端直接不让加，不做静默不一致）。
  function toggleChip(item: RefItem) {
    const exists = chips.some(c => c.id === item.id)
    if (!exists && chips.length >= MAX_CHAT_REFS) {
      // 达上限也要把焦点还给输入框，别让点击看起来「完全没反应」（上限值在菜单头部有说明）
      taRef.current?.focus()
      return
    }
    setChips(cur => (exists ? cur.filter(c => c.id !== item.id) : [...cur, { type: item.type, id: item.id, label: item.label }]))
    if (!exists && !refFromIcon) {
      const i = input.lastIndexOf('@')
      if (i >= 0) setInput(input.slice(0, i))
    }
    taRef.current?.focus()
  }

  function openRefMenu(tab: RefTab) {
    if (menu === 'ref' && refFromIcon && refTab === tab) {
      setMenu(null)
    } else {
      // 从打字态（@query）切到按钮态：把文本里残留的 @query 截掉，避免它作为正文发出
      if (menu === 'ref' && !refFromIcon) {
        const i = input.lastIndexOf('@')
        if (i >= 0) setInput(input.slice(0, i))
      }
      setMenu('ref'); setRefTab(tab); setRefFromIcon(true); setHi(0)
      void loadRefData()
    }
    taRef.current?.focus()
  }

  function handleInputChange(v: string) {
    let nextMenu = menu
    let nextFromIcon = refFromIcon
    if (v.startsWith('/') && !v.includes('\n') && !v.includes(' ')) {
      nextMenu = 'slash'
    } else if (nextMenu === 'slash') {
      nextMenu = null
    }
    const atIdx = v.lastIndexOf('@')
    if (v.endsWith('@')) {
      nextMenu = 'ref'; nextFromIcon = false
      void loadRefData()
    } else if (nextMenu === 'ref' && (
      // 按钮打开的菜单没有过滤锚点：用户一开始打字就让位，别拦着 Enter 发送；
      // 打字态则在 @ 被删掉或 query 出现空格时关闭
      nextFromIcon || atIdx < 0 || v.slice(atIdx + 1).includes(' ')
    )) {
      nextMenu = null
    }
    setInput(v)
    if (nextMenu !== menu) { setMenu(nextMenu); setHi(0) }
    if (nextFromIcon !== refFromIcon) setRefFromIcon(nextFromIcon)
  }

  function handleComposerKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // 中文/日文输入法组合态：Enter 在确认候选词、↑↓ 在选/翻候选、Esc 在取消候选、
    // Tab 在部分输入法里提交候选——这些键都归输入法，页面不抢（否则菜单高亮/关闭
    // 与候选窗双重响应）。其余键（如 Backspace 删拼音）不受影响。keyCode 229 兜底旧内核。
    if ((e.nativeEvent.isComposing || e.keyCode === 229)
      && ['Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.key)) return
    if (menu) {
      const list = menu === 'slash' ? filteredCommands() : filteredRefs()
      const n = Math.max(list.length, 1)
      if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => (h + 1) % n); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => (h - 1 + n) % n); return }
      if (e.key === 'Escape') { setMenu(null); return }
      if (e.key === 'Enter' && !e.shiftKey) {
        // 菜单打开时 Enter 永不发送：有匹配就勾选/执行，没匹配就原地不动
        //（防止 /lcear、@zzz 这类没对上的字面文本被当消息发给 AI）。
        // Shift+Enter 不拦，落到默认行为换行。
        e.preventDefault()
        if (list.length > 0) {
          const item = list[Math.min(hi, list.length - 1)]
          if (menu === 'slash') pickCommand(item as (typeof CHAT_COMMANDS)[number])
          else toggleChip(item as RefItem)
        }
        return
      }
      if (e.key === 'Tab' && menu === 'ref') {
        e.preventDefault()
        const order: RefTab[] = ['bean', 'brew', 'gear']
        setRefTab(order[(order.indexOf(refTab) + 1) % 3]); setHi(0)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); return }
    if (e.key === 'Backspace' && !input && chips.length > 0) {
      setChips(cur => cur.slice(0, -1))
    }
  }

  // ── / 指令 ──────────────────────────────
  // 本地系统消息条（指令反馈；不发服务端、不写本地缓存）。
  // 反馈条自己占一格窗口：这里顺手把窗口扩一格，调用方不必再各自 +1 抵消
  //（此前三处散落的魔法 +1 就是漏改一处即复发 off-by-one 的隐患）。
  function addSystem(text: string) {
    setMessages(cur => [...cur, { role: 'system', text, at: Date.now() }])
    setVisibleCount(c => c + 1)
  }

  function pickCommand(c: (typeof CHAT_COMMANDS)[number]) {
    if (c.cmd === '/showhistory') {
      // 支持可选参数：先填入等待补充（如条数 / 日期）
      setInput('/showhistory '); setMenu(null); setHi(0)
      taRef.current?.focus()
      return
    }
    runCommand(c.cmd)
    taRef.current?.focus()
  }

  // 执行指令；返回 true 表示这句话已按指令处理（不再发给 AI）
  function runCommand(raw: string): boolean {
    const parts = raw.trim().split(/\s+/)
    const name = (parts[0] || '').toLowerCase()
    const arg = parts[1] || ''

    if (name === '/instant') {
      setInstant(true)
      setInput(''); setMenu(null); setHi(0)
      addSystem('⚡ Instant 模式已开启：卡片将跳过草稿确认，直接创建')
      return true
    }
    if (name === '/clear') {
      // 已拍板语义：只清本机显示。服务端历史与 AI 记忆不动，刷新后可恢复。
      // 待发区（引用胶囊 / 图片）属于同一次「清空」的对象，一并清掉；
      // 向导模式的开场引导语是客户端合成的，清空后立即重 seed，别让它永久消失。
      setMessages(isWizard ? wizardSeedTurns(isBean) : [])
      setChips([])
      setPendingImages([])
      setVisibleCount(INITIAL_VISIBLE_MSGS)
      setInput(''); setMenu(null); setHi(0)
      addSystem('已清空本页显示（仅本机，刷新后可从云端恢复）')
      return true
    }
    if (name === '/showhistory') {
      setInput(''); setMenu(null); setHi(0)
      const total = messages.length
      if (!arg) {
        setVisibleCount(total)
        addSystem(`已展开全部聊天记录（共 ${total} 条）`)
      } else if (/^\d{8}$/.test(arg)) {
        const y = Number(arg.slice(0, 4)), mo = Number(arg.slice(4, 6)), d = Number(arg.slice(6, 8))
        const dayStart = new Date(y, mo - 1, d).getTime()
        const dayEnd = dayStart + 24 * 3600 * 1000
        const idx = messages.findIndex(m => m.at && m.at >= dayStart && m.at < dayEnd)
        const dateText = `${y}/${String(mo).padStart(2, '0')}/${String(d).padStart(2, '0')}`
        if (idx >= 0) {
          setVisibleCount(total - idx)
          addSystem(`已调取 ${dateText} 起的聊天记录，往上滚动查看`)
        } else {
          addSystem(`没有找到 ${dateText} 的聊天记录（云端保留最近 80 条）`)
        }
      } else if (/^\d+$/.test(arg)) {
        const n = Math.max(1, Math.min(Number(arg), total))
        setVisibleCount(n)
        addSystem(`已显示最近 ${n} 条聊天记录`)
      } else {
        addSystem(`参数无法识别：${arg}（支持条数如 5，或日期如 20260628）`)
      }
      return true
    }
    return false
  }

  // ── 草稿卡状态回写（唯一机制）──────────────────────────
  // 定位优先级：resIdx 位置的 ui_state_id（后端给每条 result 都发了，跨 patch 稳定）
  // > 对象引用 > turn 时间戳兜底。用 findIndex 只写一条——两轮消息 Date.now 碰撞
  //（浏览器降精度/连发）时纯 at 匹配会把无关消息的同位卡片一并污染。
  function locateTurnIndex(
    cur: ChatTurn[],
    turnAt: number | undefined,
    resIdx: number,
    result: ActionResult,
  ): number {
    const uiStateId = typeof result.output?.ui_state_id === 'string' ? result.output.ui_state_id : null
    let idx = -1
    if (uiStateId) {
      idx = cur.findIndex(m =>
        m.role === 'assistant' && m.results?.[resIdx]?.output?.ui_state_id === uiStateId)
    }
    if (idx < 0) {
      idx = cur.findIndex(m => m.role === 'assistant' && m.results?.[resIdx] === result)
    }
    if (idx < 0 && turnAt !== undefined) {
      idx = cur.findIndex(m => m.role === 'assistant' && m.at === turnAt && !!m.results?.[resIdx])
    }
    return idx
  }

  async function patchTurnResult(
    turnAt: number | undefined,
    resIdx: number,
    result: ActionResult,
    patch: Record<string, unknown>,
    message?: string,
  ) {
    const uiStateId = typeof result.output?.ui_state_id === 'string' ? result.output.ui_state_id : null
    setMessages(cur => {
      const idx = locateTurnIndex(cur, turnAt, resIdx, result)
      if (idx < 0) return cur
      return cur.map((m, i) => {
        if (i !== idx || !m.results) return m
        let nextText = m.text
        const results = m.results.map((r, j) => {
          if (j !== resIdx) return r
          if (message) {
            const oldMessage = r.message?.trim()
            if (oldMessage && nextText?.includes(oldMessage)) {
              nextText = nextText.replace(oldMessage, message)
            } else if (!nextText?.trim()) {
              nextText = message
            }
          }
          return { ...r, message: message ?? r.message, output: { ...(r.output ?? {}), ...patch } }
        })
        return { ...m, text: nextText, results }
      })
    })
    // 建了新豆卡/记录 → @ 引用菜单的缓存过期，下次打开重新拉取
    if (patch.saved_bean_id || patch.saved_record_id) refLoadedRef.current = false
    if (uiStateId) {
      try {
        await patchCoffeaSessionResult(uiStateId, patch, message, getToken())
      } catch (err) {
        console.warn('Failed to persist Coffea card state', err)
      }
    }
  }

  // Instant 自动确认前后，给卡片打/清「处理中」本地锁（persistTurns 落盘前会剥掉）：
  // 锁住期间草稿卡的保存/忽略按钮禁用，防止与后台确认并发造成重复建档。
  function setInstantLock(turnAt: number | undefined, resIdx: number, result: ActionResult, locked: boolean) {
    setMessages(cur => {
      const idx = locateTurnIndex(cur, turnAt, resIdx, result)
      if (idx < 0) return cur
      return cur.map((m, i) => {
        if (i !== idx || !m.results) return m
        return {
          ...m,
          results: m.results.map((r, j) =>
            j === resIdx ? { ...r, output: { ...(r.output ?? {}), instant_confirming: locked || undefined } } : r),
        }
      })
    })
  }

  // 拿到 AI 结果后，把可一步到位的草稿直接确认落库（等同用户立即点了「保存」）。
  // 不自动的场景全部回落草稿卡人工处理：冲煮匹配不到已有豆卡（已拍板）；
  // 豆卡与已有豆同名（后端为防重复建档故意降级为草稿，Instant 必须尊重这个降级）。
  async function instantConfirmResults(turn: ChatTurn) {
    const results = turn.results ?? []
    const token = getToken()
    // 候选：可自动确认类型且还是草稿态的卡片
    const candidates = results
      .map((r, j) => ({ r, j }))
      .filter(({ r }) => {
        const o = r.output ?? {}
        return (r.type === 'create_or_update_bean_card' || r.type === 'read_bean_card_image' || r.type === 'brew_record_parse')
          && o.draft && !o.saved_bean_id && !o.saved_record_id && !o.dismissed
      })
    if (candidates.length === 0) return
    // 同帧批量预锁：在任何 await 之前把全部候选卡的手动按钮禁掉。
    // 逐卡上锁会留出「前一张卡的网络等待期间，后面的卡还能手动点」的重复建档窗口。
    setMessages(cur => {
      const idx = locateTurnIndex(cur, turn.at, candidates[0].j, candidates[0].r)
      if (idx < 0) return cur
      return cur.map((m, i) => (i !== idx || !m.results) ? m : {
        ...m,
        results: m.results.map((r2, j2) => candidates.some(c => c.j === j2)
          ? { ...r2, output: { ...(r2.output ?? {}), instant_confirming: true } }
          : r2),
      })
    })
    let beansList: Pick<Bean, 'bean_id' | 'name'>[] | null = null
    for (const { r, j } of candidates) {
      // 从最新状态重读该卡片（锁前一瞬用户可能已点忽略/保存）
      const liveIdx = locateTurnIndex(messagesLiveRef.current, turn.at, j, r)
      const live = (liveIdx >= 0 ? messagesLiveRef.current[liveIdx]?.results?.[j]?.output : null) ?? r.output ?? {}
      const draft = live.draft as Record<string, unknown> | undefined
      let saved = false
      try {
        if (!draft || live.saved_bean_id || live.saved_record_id || live.dismissed) continue
        if (!beansList) beansList = await getBeans({}, token)
        if (r.type === 'create_or_update_bean_card' || r.type === 'read_bean_card_image') {
          const name = typeof draft.name === 'string' ? draft.name.trim() : ''
          if (name && findBeanByName(beansList, name)) continue // 同名豆：保留草稿由用户决定
          const created = await confirmBean(
            sanitizeBeanDraft(draft as BeanDraft),
            typeof live.raw_input === 'string' ? live.raw_input : undefined,
            token,
            beanDraftSource(r.type),
          )
          // 同轮后续卡片的同名检测 / 豆卡匹配要看得见这张新豆，更新本地快照
          if (name) beansList.push({ bean_id: created.bean_id, name })
          await patchTurnResult(turn.at, j, r, { saved_bean_id: created.bean_id, instant_confirming: undefined }, '⚡ Instant：已直接保存到豆仓。')
          saved = true
        } else {
          const name = typeof draft.bean_name === 'string' ? draft.bean_name.trim() : ''
          const match = name && beansList ? findBeanByName(beansList, name) : undefined
          if (!match) continue // 匹配不到豆卡：保留草稿卡人工补
          const res = await confirmBrew(
            draft,
            typeof live.raw_input === 'string' ? live.raw_input : undefined,
            match.bean_id,
            token,
          )
          await patchTurnResult(turn.at, j, r, { saved_record_id: res.brew_id, saved_recap: res.recap, instant_confirming: undefined }, '⚡ Instant：已直接保存到冲煮记录。')
          saved = true
        }
      } catch {
        // 确认失败（缺必填等）：finally 统一解锁，保留草稿卡人工处理
      } finally {
        // 解锁集中在一处：任何提前 continue / 异常路径都不可能漏掉（曾散落三处靠人肉维持）
        if (!saved) setInstantLock(turn.at, j, r, false)
      }
    }
  }

  async function send(text?: string) {
    const t = (text ?? input).trim()
    // / 开头的输入先按指令解析（菜单开着时 Enter 已被菜单拦截，这里处理直接回车/点发送）
    if (t.startsWith('/') && runCommand(t)) return
    if ((!t && pendingImages.length === 0 && chips.length === 0) || sending || preparingImages) return
    interactedRef.current = true // 此后迟到的历史加载不再覆盖进行中的对话
    const images = pendingImages
    const attachments: CoffeaAttachment[] = images.map(d => ({
      type: 'image',
      data_url: d,
      mime_type: dataUrlMime(d),
    }))
    // @ 引用随本条消息发出并从输入框清掉。后端要求消息非空：
    // 只发引用 / 只发图片不打字时分别用占位文本，别让空串被 422 打回。
    const sentChips = chips
    const messageText = t || (sentChips.length > 0 ? '（引用了以下记录）' : '（发送了图片）')

    setInput('')
    setPendingImages([])
    setChips([])
    setMenu(null)
    setSending(true)
    setMessages(cur => [
      ...cur,
      { role: 'user', text: messageText, images, refs: sentChips.length > 0 ? sentChips : undefined, at: Date.now() },
      { role: 'assistant', pending: true },
    ])

    const controller = new AbortController()
    abortRef.current = controller
    // 自动超时：网络卡住/请求丢失时别让界面永久转圈（区别于用户手动「停止」）。
    // 带图轮要走视觉模型（较慢），给足时间，避免后端其实成功了前端却先判超时。
    const timeout = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), 150_000)
    try {
      const res = await sendCoffeaMessage(
        {
          message: messageText,
          session_id: sessionId,
          attachments,
          ...(isBean ? { mode: 'bean_create' as const } : {}),
          ...(sentChips.length > 0
            ? { references: sentChips.filter(c => c.id).map(c => ({ type: c.type, id: c.id! })) }
            : {}),
        },
        getToken(),
        controller.signal,
      )
      setSessionId(res.session_id)

      // reply 是后端组装好的主回复；results 只作为动作明细展示，不再由前端决定主气泡正文。
      let turn: ChatTurn = { role: 'assistant', text: res.reply, results: res.results, at: Date.now() }

      // 兜底：永远不要留空气泡
      if (!turn.text?.trim() && !(turn.results && turn.results.length > 0)) {
        turn = { ...turn, text: '已收到，但暂时没有更多内容可显示。' }
      }

      setMessages(cur => {
        const next = [...cur]
        next[next.length - 1] = turn
        return next
      })
      // Instant 模式：把本轮可一步到位的草稿直接确认（按 turn 时间戳定位，不依赖下标）
      if (instantMode && turn.results?.some(r => r.output?.draft)) {
        void instantConfirmResults(turn)
      }
    } catch (err) {
      // abort 分两种：自动超时 vs 用户手动「停止」。后端不支持中途取消，
      // 本次请求服务端仍会跑完并计入额度，停止/超时只是前端不再等待结果。
      if (controller.signal.aborted) {
        const timedOut = (controller.signal.reason as DOMException | undefined)?.name === 'TimeoutError'
        const text = timedOut
          ? '响应超时了，网络似乎不太稳定，请重试一下。'
          : '（已停止本次回复）'
        setMessages(cur => {
          const next = [...cur]
          next[next.length - 1] = { role: 'assistant', text, at: Date.now() }
          return next
        })
        return
      }
      const quota = isQuotaExceeded(err)
      const msg = err instanceof Error ? err.message : '请求失败，请稍后重试。'
      setMessages(cur => {
        const next = [...cur]
        next[next.length - 1] = { role: 'assistant', error: msg, quota, at: Date.now() }
        return next
      })
      // 请求真正失败（非 abort，服务端没收到）：把引用胶囊还给输入框，别让用户重选。
      // 合并方向：用户此刻眼前正选着的（cur）优先保位，失败的 sentChips 补进剩余空位——
      // 反过来会在封顶时把用户刚选的胶囊静默换成另一批。abort/超时不还（服务端可能已处理）。
      if (sentChips.length > 0) {
        setChips(cur => {
          const merged = [...cur]
          for (const c of sentChips) {
            if (!merged.some(m2 => m2.id === c.id) && merged.length < MAX_CHAT_REFS) merged.push(c)
          }
          return merged
        })
      }
    } finally {
      clearTimeout(timeout)
      abortRef.current = null
      setSending(false)
    }
  }

  function stopSending() {
    abortRef.current?.abort()
  }

  // 菜单高亮下标：打字过滤把列表缩短后 hi 可能越界（会导致没有任何一行高亮），
  // 渲染与 Enter 勾选都用钳到末项后的值，视觉和行为保持一致。
  const menuHi = menu
    ? Math.min(hi, Math.max((menu === 'slash' ? filteredCommands() : filteredRefs()).length - 1, 0))
    : 0

  return (
    <div
      ref={chatRootRef}
      className="flex flex-col h-full"
      style={pinnedHeight != null ? { height: pinnedHeight } : undefined}
    >
      <div
        ref={msgsRef}
        onScroll={() => {
          const el = msgsRef.current
          if (!el) return
          const goingUp = el.scrollTop < lastScrollTopRef.current
          lastScrollTopRef.current = el.scrollTop
          if (goingUp && el.scrollTop < 60 && hiddenCount > 0) revealOlder()
        }}
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-6"
      >
      {/* 消息流与输入框同列限宽，桌面居中（手机等于全宽） */}
      <div className={`max-w-3xl mx-auto ${messages.length === 0 ? 'h-full' : 'space-y-6'}`}>

        {/* 更早的历史（窗口外）：点按展开，或滚动到顶自动展开 */}
        {hiddenCount > 0 && (
          <div className="flex justify-center">
            <button
              onClick={revealOlder}
              className="text-xs text-dc-text-3 bg-dc-subtle rounded-full px-3.5 py-1.5 hover:text-dc-accent hover:bg-dc-accent-light transition-colors"
            >
              查看更早消息（还有 {hiddenCount} 条）
            </button>
          </div>
        )}

        {/* Empty hero */}
        {messages.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center gap-6 text-center">
            <div>
              <div className="w-12 h-12 rounded-full bg-dc-accent-light flex items-center justify-center mx-auto mb-3 overflow-hidden border border-dc-border">
                <img src="/logo.png" alt="DeepCoffee" className="w-full h-full object-contain p-1" />
              </div>
              <h2 className="font-semibold text-dc-text-1 mb-1">Coffea</h2>
              <p className="text-sm text-dc-text-3">描述冲煮、上传豆袋照片，或问任何关于咖啡的问题</p>
            </div>
            <div className="w-full max-w-md space-y-2 text-left">
              <p className="text-xs text-dc-text-3 px-1">快速开始</p>
              {hints.map(s => (
                <button
                  key={s}
                  onClick={() => send(s)}
                  className="w-full text-left text-sm text-dc-text-2 dc-card px-4 py-3 hover:border-dc-accent hover:text-dc-accent hover:bg-dc-accent-light transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Message thread（只渲染窗口内的最近若干条） */}
        {visibleMessages.map((m, i) => {
          const absIdx = hiddenCount + i // messages 里的绝对下标（草稿卡回写状态要用）
          // 微信式居中时间戳：首条带时间的消息，或与上一条带时间消息间隔超过阈值
          let showTime = false
          if (m.at) {
            let prevAt: number | undefined
            for (let j = i - 1; j >= 0; j--) {
              if (visibleMessages[j].at) { prevAt = visibleMessages[j].at; break }
            }
            showTime = prevAt === undefined || m.at - prevAt > TIME_GAP_MS
          }
          const bubble = m.role === 'system' ? (
            <div className="flex justify-center">
              <span className="text-xs text-dc-text-3 bg-dc-subtle rounded-full px-3.5 py-1.5">{m.text}</span>
            </div>
          ) : m.role === 'user' ? (
            <div className="flex gap-3 justify-end">
              <div className="space-y-2 max-w-lg">
                {m.images && m.images.length > 0 && (
                  <div className="flex flex-wrap gap-2 justify-end">
                    {m.images.map((src, j) => (
                      <button
                        key={j}
                        type="button"
                        onClick={() => setLightboxSrc(src)}
                        aria-label="查看大图"
                        className="block rounded-lg overflow-hidden border border-dc-border cursor-zoom-in hover:opacity-90 transition-opacity"
                      >
                        <img src={src} alt="附件" className="w-24 h-24 object-cover" />
                      </button>
                    ))}
                  </div>
                )}
                {(m.text || (m.refs && m.refs.length > 0)) && (
                  <div className="bg-dc-accent text-white text-sm px-4 py-3 rounded-[18px_4px_18px_18px] whitespace-pre-wrap break-words space-y-2">
                    {m.refs && m.refs.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {m.refs.map((ref, j) => (
                          <span key={j} className="inline-flex items-center gap-1 bg-white/20 rounded-lg px-2 py-0.5 text-xs">
                            <RefTypeIcon type={ref.type} size={12} />
                            @{ref.label}
                          </span>
                        ))}
                      </div>
                    )}
                    {m.text && <span>{m.text}</span>}
                  </div>
                )}
              </div>
              <UserAvatar />
            </div>
          ) : (
            <div className="flex gap-3 items-start">
              <AiAvatar />
              {m.pending ? (
                <TypingDots />
              ) : m.quota ? (
                <QuotaNotice message={m.error} />
              ) : m.error ? (
                <div className="bg-red-50 border border-red-100 text-sm px-4 py-3 rounded-2xl rounded-tl-sm max-w-lg flex items-start gap-2">
                  <AlertTriangle size={14} className="text-dc-red flex-shrink-0 mt-0.5" />
                  <span className="text-dc-red">{m.error}</span>
                </div>
              ) : (
                <div className="space-y-3 max-w-lg w-full">
                  {m.text && (
                    <div className="bg-white border border-dc-border text-sm px-4 py-3 rounded-[4px_18px_18px_18px] text-dc-text-1 leading-relaxed">
                      <ChatMarkdown text={m.text} />
                    </div>
                  )}
                  {m.results?.map((r, j) => {
                    if (r.type === 'read_bean_card_image' && r.output?.auto_saved && typeof r.output.bean_id === 'string') {
                      return <AutoSavedBeanCard key={j} beanId={r.output.bean_id} />
                    }
                    if (r.type === 'brew_record_offer') {
                      return <BrewRecordOffer key={j} result={r} onSend={(text) => send(text)} />
                    }
                    if ((r.type === 'read_bean_card_image' || r.type === 'create_or_update_bean_card') && r.output?.draft) {
                      return <ChatBeanDraft key={j} result={r} onPatch={(patch, message) => patchTurnResult(m.at, j, r, patch, message)} />
                    }
                    if (r.type === 'brew_record_parse' && r.output?.draft) {
                      return (
                        <ChatBrewDraft
                          key={j}
                          result={r}
                          linkedBeanId={linkedBeanId}
                          onPatch={(patch, message) => patchTurnResult(m.at, j, r, patch, message)}
                        />
                      )
                    }
                    if (r.type === 'equipment_capture' && r.output?.items) {
                      return <ChatEquipmentDraft key={j} result={r} onPatch={(patch, message) => patchTurnResult(m.at, j, r, patch, message)} />
                    }
                    return <ActionResultCard key={j} result={r} replyText={m.text} />
                  })}
                </div>
              )}
            </div>
          )
          return (
            <div key={absIdx} className="space-y-6">
              {showTime && m.at && <TimeDivider at={m.at} />}
              {bubble}
            </div>
          )
        })}

        {/* Quick hints before first user message：只属于向导 seed 场景。
            不加 isWizard 的话，普通对话 /clear 后只剩系统条（length>0 且无 user turn），
            演示用的 mock 建议按钮会凭空出现在正常对话里。 */}
        {isWizard && messages.length > 0 && !hasUserTurn && (
          <div className="flex gap-3 items-start">
            <div className="w-8 flex-shrink-0" />
            <div className="space-y-1.5 max-w-lg w-full">
              {hints.map(h => (
                <button
                  key={h}
                  onClick={() => send(h)}
                  className="block w-full text-left text-xs text-dc-text-3 bg-dc-subtle rounded-lg px-3 py-2 hover:bg-dc-accent-light hover:text-dc-accent transition-colors"
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      </div>

      {/* Input bar：白色大圆角卡片——chips / 多行输入 / 工具栏（引用按钮 + Instant + 发送） */}
      <div className="px-4 sm:px-6 pb-3 sm:pb-6 pt-1 bg-dc-bg">
        <div className="max-w-3xl mx-auto relative">

          {/* ／ 指令菜单 */}
          {menu === 'slash' && (
            <div className="absolute bottom-full left-0 right-0 mb-2 bg-white border border-dc-border rounded-2xl shadow-lg p-2 z-20">
              <div className="px-3 pt-1.5 pb-1 text-xs text-dc-text-3 tracking-wide">指令</div>
              {filteredCommands().map((c, i) => (
                <button
                  key={c.cmd}
                  onClick={() => pickCommand(c)}
                  onMouseEnter={() => setHi(i)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left ${i === menuHi ? 'bg-dc-subtle' : ''}`}
                >
                  <span className="text-sm font-semibold text-dc-text-1 font-mono">{c.cmd}</span>
                  <span className="text-xs text-dc-text-3">{c.desc}</span>
                </button>
              ))}
              {filteredCommands().length === 0 && (
                <div className="px-3 py-2.5 text-xs text-dc-text-3">没有匹配的指令</div>
              )}
            </div>
          )}

          {/* @ 引用选择器（咖啡豆 / 冲煮记录 / 器具，可多选） */}
          {menu === 'ref' && (
            <div className="absolute bottom-full left-0 right-0 mb-2 bg-white border border-dc-border rounded-2xl shadow-lg p-2 z-20">
              <div className="flex gap-1 px-1 pt-1 pb-2 items-center">
                {REF_TABS.map(tab => (
                  <button
                    key={tab.key}
                    onClick={() => { setRefTab(tab.key); setHi(0) }}
                    className={`text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors ${
                      refTab === tab.key ? 'bg-dc-accent-light text-dc-accent' : 'text-dc-text-3 hover:bg-dc-subtle'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
                <span className="ml-auto pr-2 text-xs text-dc-text-3 hidden sm:inline">可多选（最多 {MAX_CHAT_REFS} 条）· ↑↓ 选择 · Enter 勾选 · Tab 切换 · Esc 关闭</span>
              </div>
              <div className="max-h-64 overflow-y-auto">
                {refLoading && !refData && (
                  <div className="px-3 py-2.5 text-xs text-dc-text-3">加载中…</div>
                )}
                {!refLoading && !refData && (
                  <button onClick={() => { refLoadedRef.current = false; void loadRefData() }} className="px-3 py-2.5 text-xs text-dc-accent hover:underline">
                    加载失败，点击重试
                  </button>
                )}
                {filteredRefs().map((ref, i) => {
                  const selected = chips.some(c => c.id === ref.id)
                  return (
                    <button
                      key={ref.id}
                      onClick={() => toggleChip(ref)}
                      onMouseEnter={() => setHi(i)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left ${i === menuHi ? 'bg-dc-subtle' : ''}`}
                    >
                      <span className="text-sm font-medium text-dc-text-1 truncate">{ref.label}</span>
                      {ref.meta && <span className="text-xs text-dc-text-3 truncate flex-shrink min-w-0">{ref.meta}</span>}
                      <span className="ml-auto text-dc-accent text-sm font-bold flex-shrink-0 w-4">{selected ? '✓' : ''}</span>
                    </button>
                  )
                })}
                {refData && filteredRefs().length === 0 && (
                  <div className="px-3 py-2.5 text-xs text-dc-text-3">没有匹配的记录</div>
                )}
              </div>
            </div>
          )}

          <div className="bg-white border-[1.5px] border-dc-border rounded-[22px] shadow-sm px-3 pt-2.5 pb-2 focus-within:border-dc-accent transition-colors">
            {(pendingImages.length > 0 || preparingImages) && (
              <div className="flex flex-wrap gap-2 px-1 pb-2">
                {pendingImages.map((src, i) => (
                  <div key={i} className="relative">
                    <img src={src} alt="待发送" className="w-16 h-16 object-cover rounded-lg border border-dc-border" />
                    <button
                      onClick={() => setPendingImages(cur => cur.filter((_, j) => j !== i))}
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-dc-text-1 text-white flex items-center justify-center"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
                {preparingImages && (
                  <div className="h-16 px-3 rounded-lg border border-dc-border bg-dc-subtle flex items-center text-xs text-dc-text-3">
                    图片处理中…
                  </div>
                )}
              </div>
            )}

            {/* @ 引用胶囊（输入框内） */}
            {chips.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-1 pb-2">
                {chips.map(chip => (
                  <span
                    key={chip.id ?? chip.label}
                    className="inline-flex items-center gap-1.5 bg-dc-accent-light border border-dc-accent/20 rounded-xl pl-2.5 pr-1.5 py-1 text-xs font-medium text-dc-accent"
                  >
                    <RefTypeIcon type={chip.type} size={13} />
                    @{chip.label}
                    <button
                      onClick={() => setChips(cur => cur.filter(c => c.id !== chip.id))}
                      className="w-4 h-4 rounded-full flex items-center justify-center text-dc-accent/60 hover:bg-dc-accent/10 hover:text-dc-accent"
                      aria-label={`移除引用 ${chip.label}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <textarea
              ref={taRef}
              value={input}
              onChange={e => handleInputChange(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              disabled={sending}
              rows={1}
              className="w-full resize-none bg-transparent border-0 focus:outline-none text-sm leading-relaxed px-1 py-1.5 max-h-40 overflow-y-auto placeholder:text-dc-text-3 disabled:opacity-50 disabled:cursor-not-allowed"
              placeholder={sending ? 'Coffea 思考中…' : preparingImages ? '图片处理中…' : '关于咖啡的一切，都可以问我'}
            />

            {/* 工具栏：上传 + 三类引用按钮 | 提示 | Instant 胶囊 + 发送 */}
            <div className="flex items-center gap-0.5 pt-1">
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={e => handleFiles(e.target.files)} />
              <button
                onClick={() => fileRef.current?.click()}
                disabled={sending || preparingImages}
                title="上传图片"
                aria-label="上传图片"
                className="text-dc-text-2 hover:text-dc-accent hover:bg-dc-subtle rounded-lg p-2 flex-shrink-0 disabled:opacity-40 transition-colors"
              >
                <Plus size={19} />
              </button>
              {REF_TABS.map(tab => (
                <button
                  key={tab.key}
                  onClick={() => openRefMenu(tab.key)}
                  title={`引用${tab.label}`}
                  className={`flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                    menu === 'ref' && refTab === tab.key
                      ? 'bg-dc-accent-light text-dc-accent'
                      : 'text-dc-text-2 hover:bg-dc-subtle hover:text-dc-accent'
                  }`}
                >
                  <RefTypeIcon type={tab.key} size={16} />
                  <span className="hidden sm:inline">{tab.btnLabel}</span>
                </button>
              ))}
              <span className="ml-2 text-xs text-dc-text-3 hidden md:inline">输入 @ 引用记录 · / 调用指令 · Shift+Enter 换行</span>

              <div className="ml-auto flex items-center gap-2 flex-shrink-0">
                {/* Instant 模式标记：比 @ 胶囊更淡的中性色，明显区别于引用胶囊 */}
                {instantMode && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-dc-subtle/70 pl-2.5 pr-1.5 py-1 text-xs text-dc-text-3">
                    Instant
                    <button
                      onClick={() => { setInstant(false); addSystem('Instant 模式已关闭'); taRef.current?.focus() }}
                      title="关闭 Instant 模式"
                      className="w-4 h-4 rounded-full flex items-center justify-center hover:bg-dc-border hover:text-dc-text-1"
                    >
                      <X size={11} />
                    </button>
                  </span>
                )}
                {sending ? (
                  <button
                    onClick={stopSending}
                    title="停止"
                    className="btn-primary rounded-full p-2"
                  >
                    <Square size={15} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    onClick={() => send()}
                    disabled={preparingImages || (!input.trim() && pendingImages.length === 0 && chips.length === 0)}
                    title="发送"
                    className="btn-primary rounded-full p-2 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Send size={15} />
                  </button>
                )}
              </div>
            </div>
          </div>
          <p className="text-center text-xs text-dc-text-3 mt-2">Coffea 也可能会犯错。请核查关键信息。</p>
        </div>
      </div>
      <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />
    </div>
  )
}

// ─────────────────────────────────────────────────────────
// 建豆卡结构化流程（parse → 草稿确认 → confirm）
// ─────────────────────────────────────────────────────────
function DraftInput({
  label, value, lowConf, onChange, placeholder,
}: {
  label: string; value: string; lowConf?: boolean
  onChange: (value: string) => void; placeholder?: string
}) {
  return (
    <label className="block">
      <span className="text-xs text-dc-text-3 mb-1 block">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={`dc-input text-sm ${lowConf ? 'border-dc-yellow bg-dc-yellow-bg/50' : ''}`}
      />
    </label>
  )
}

// 可搜索下拉 + 自由输入/新增（吃公共实体目录 ∪ 用户已有值），和表单 BeanForm 的 ComboField 一致；lowConf 复用 Combobox.highlight。
function DraftCombo({
  label, value, options, lowConf, placeholder, onInput, onSelect,
}: {
  label: string; value: string; options: ComboOption[]; lowConf?: boolean
  placeholder?: string; onInput: (value: string) => void; onSelect: (value: string) => void
}) {
  return (
    <label className="block">
      <span className="text-xs text-dc-text-3 mb-1 block">{label}</span>
      <Combobox
        options={options}
        value={value}
        placeholder={placeholder ?? `输入或选择${label}`}
        highlight={lowConf}
        onInput={onInput}
        onSelect={onSelect}
      />
    </label>
  )
}

function BeanDraftCard({
  draft, confidence, lowConfidenceFields, clarification, error, saving, suggestions, onChange, onConfirm, onRetry,
  retryLabel = '重新描述', savingLabel,
}: {
  draft: BeanDraft | null
  confidence: number | null
  lowConfidenceFields: string[]
  clarification?: string | null
  error: string
  saving: boolean
  suggestions: BeanFieldSuggestions
  onChange: (draft: BeanDraft) => void
  onConfirm: () => void
  onRetry: () => void
  retryLabel?: string
  savingLabel?: string
}) {
  if (!draft) {
    return (
      <div className="dc-card p-4">
        <div className="flex items-start gap-2">
          <AlertTriangle size={14} className="text-dc-yellow flex-shrink-0 mt-0.5" />
          <div>
            <div className="text-sm font-semibold text-dc-text-1 mb-1">豆卡识别失败</div>
            <p className="text-sm text-dc-text-3">{error || '请换一种描述方式再试一次。'}</p>
          </div>
        </div>
        <button onClick={onRetry} className="btn-secondary text-sm py-2 mt-4">重新描述</button>
      </div>
    )
  }

  const isLow = (field: string) => lowConfidenceFields.includes(field)
  const setField = <K extends keyof BeanDraft>(key: K, value: BeanDraft[K]) => {
    onChange({ ...draft, [key]: value })
  }
  const components = draft.bean_components?.length ? draft.bean_components : []
  const writeComponents = (next: BeanComponent[]) => onChange({ ...draft, bean_components: next })
  const setComponent = (index: number, patch: Partial<BeanComponent>) => {
    writeComponents(components.map((component, i) => i === index ? { ...component, ...patch } : component))
  }
  const addComponent = () => writeComponents([
    ...components,
    {
      origin_name: '', coffee_source_name: '', green_bean_merchant_name: '', green_bean_product_name: '',
      process_name: '', varietal_names: [], altitude_text: '', harvest_date_text: '', share_text: '',
    },
  ])
  const removeComponent = (index: number) => writeComponents(components.filter((_, i) => i !== index))
  const activeComponents = components.filter(beanComponentHasContent)
  const canSave = Boolean(
    (draft.name?.trim() || draft.roaster_product_name?.trim())
    && draft.roaster_name?.trim()
    && activeComponents.length > 0
    && activeComponents.every(component => component.origin_name?.trim() && component.process_name?.trim()),
  )

  return (
    <div className="dc-card overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-dc-border">
        <span className="text-sm font-semibold text-dc-text-1">豆卡草稿</span>
        {confidence !== null && (
          <span className="text-xs bg-dc-green-bg text-dc-green px-2 py-0.5 rounded-full font-medium">
            识别度 {Math.round(confidence * 100)}%
          </span>
        )}
      </div>

      <div className="p-4 space-y-3">
        <DraftInput
          label="豆卡名称"
          value={draft.name ?? ''}
          lowConf={isLow('name')}
          onChange={(value) => setField('name', value)}
          placeholder="例如：翡翠庄园 瑰夏 水洗"
        />
        <div className="grid sm:grid-cols-2 gap-3">
          <DraftCombo label="烘焙商" value={draft.roaster_name ?? ''} options={suggestions.roasters} lowConf={isLow('roaster_name')} onInput={(value) => setField('roaster_name', value)} onSelect={(value) => setField('roaster_name', value)} />
          <DraftInput label="烘焙商产品 / 批次名" value={draft.roaster_product_name ?? ''} lowConf={isLow('roaster_product_name')} onChange={(value) => setField('roaster_product_name', value)} />
          <DraftInput label="烘焙日期" value={draft.roast_date_text ?? ''} lowConf={isLow('roast_date_text')} onChange={(value) => setField('roast_date_text', value)} />
          <DraftInput label="净含量" value={draft.net_weight_text ?? ''} lowConf={isLow('net_weight_text')} onChange={(value) => setField('net_weight_text', value)} />
        </div>
        <div className="border-t border-dc-border pt-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-dc-text-2">豆源（单豆填 1 条，拼配可加多条）</span>
            <button type="button" onClick={addComponent} className="text-xs text-dc-accent inline-flex items-center gap-1">
              <Plus size={12} />
              添加豆源
            </button>
          </div>
          {components.length === 0 ? (
            <p className="text-xs text-dc-text-3">点「添加豆源」填写产地、处理法、品种等信息。</p>
          ) : (
            <div className="space-y-3">
              {components.map((component, index) => (
                <div key={index} className="border border-dc-border rounded-lg p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-medium text-dc-text-1">豆源 {index + 1}</span>
                    {components.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeComponent(index)}
                        className="text-dc-red hover:bg-dc-red/5 rounded-md p-1"
                        aria-label="删除豆源"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <DraftCombo label="产地" value={component.origin_name ?? ''} options={suggestions.origins} onInput={(value) => setComponent(index, { origin_name: value })} onSelect={(value) => setComponent(index, { origin_name: value })} />
                    <DraftInput label="生产者/庄园/处理站" value={component.coffee_source_name ?? ''} onChange={(value) => setComponent(index, { coffee_source_name: value })} />
                    <DraftCombo label="处理法" value={component.process_name ?? ''} options={suggestions.processes} onInput={(value) => setComponent(index, { process_name: value })} onSelect={(value) => setComponent(index, { process_name: value })} />
                    <DraftCombo
                      label="品种"
                      value={(component.varietal_names ?? []).join('，')}
                      options={suggestions.varietals}
                      placeholder="输入或选择品种，多个用逗号分隔"
                      onInput={(value) => setComponent(index, { varietal_names: value.split(/[，,]/).map((item) => item.trim()).filter(Boolean) })}
                      onSelect={(value) => {
                        const cur = component.varietal_names ?? []
                        if (!cur.includes(value)) setComponent(index, { varietal_names: [...cur, value] })
                      }}
                    />
                    <DraftInput label="生豆商/进口商" value={component.green_bean_merchant_name ?? ''} onChange={(value) => setComponent(index, { green_bean_merchant_name: value })} />
                    <DraftInput label="生豆商产品" value={component.green_bean_product_name ?? ''} onChange={(value) => setComponent(index, { green_bean_product_name: value })} />
                    <DraftInput label="海拔" value={component.altitude_text ?? ''} onChange={(value) => setComponent(index, { altitude_text: value })} />
                    <DraftInput label="采收期" value={component.harvest_date_text ?? ''} onChange={(value) => setComponent(index, { harvest_date_text: value })} />
                    <DraftInput label="占比/说明" value={component.share_text ?? ''} onChange={(value) => setComponent(index, { share_text: value })} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <label className="block">
          <span className="text-xs text-dc-text-3 mb-1 block">备注</span>
          <textarea
            value={draft.private_notes ?? ''}
            onChange={(event) => setField('private_notes', event.target.value)}
            className="dc-input text-sm min-h-[72px] resize-none leading-relaxed"
          />
        </label>
      </div>

      {(clarification || error || lowConfidenceFields.length > 0) && (
        <div className="px-4 py-2.5 bg-dc-yellow-bg border-t border-yellow-100 flex items-center gap-2">
          <AlertTriangle size={12} className="text-dc-yellow flex-shrink-0" />
          <span className="text-xs text-dc-yellow">{error || clarification || '黄色字段建议确认后再保存'}</span>
        </div>
      )}

      <div className="px-4 py-3 border-t border-dc-border flex gap-2">
        <button
          onClick={onConfirm}
          disabled={saving || !canSave}
          className="btn-primary text-sm py-2 flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? (savingLabel ?? '保存中…') : '确认保存'}
        </button>
        {/* 保存进行中忽略也要禁用（视觉与行为一致，别只在 handler 里静默吞点击） */}
        <button onClick={onRetry} disabled={saving} className="btn-secondary text-sm py-2 disabled:opacity-50 disabled:cursor-not-allowed">{retryLabel}</button>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────
function ChatInner() {
  const searchParams = useSearchParams()
  const newMode = searchParams.get('new')        // '1' = 冲煮记录向导, 'bean' = 建豆卡向导, null = 通用会话
  const linkedBeanId = searchParams.get('bean_id')
  const linkedBrewId = searchParams.get('brew')  // 冲煮记录详情「问 AI」带入的讨论上下文

  return <CoffeaChat newMode={newMode} linkedBeanId={linkedBeanId} linkedBrewId={linkedBrewId} />
}

export default function ChatPage() {
  return (
    <Suspense fallback={null}>
      <ChatInner />
    </Suspense>
  )
}
