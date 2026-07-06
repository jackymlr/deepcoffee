// 我的器具 API（/v1/equipment）。当前模型是按类别保存的单件器具库存。
import { apiFetch } from './client'

export type EquipmentCategory = 'brewer' | 'grinder' | 'filter_media' | 'water'

// 器具类别的中文名（单源：器具页表单与聊天 @ 引用菜单共用，别再各自维护一份）
export const EQUIPMENT_CATEGORY_LABEL: Record<EquipmentCategory, string> = {
  brewer: '冲煮器具',
  grinder: '磨豆机',
  filter_media: '过滤介质',
  water: '用水',
}

export interface EquipmentProfile {
  id: string
  category: EquipmentCategory
  name: string
  notes?: string | null
  is_default: boolean
  created_at: string
  updated_at: string
}

export interface EquipmentInput {
  category?: EquipmentCategory
  name?: string
  notes?: string
  is_default?: boolean
}

export function listEquipment(): Promise<EquipmentProfile[]> {
  return apiFetch('/equipment')
}

// 公共器具目录的一条：规范名 + 别名（别名供前端模糊搜索匹配，如 V60 02 / 锥形 / Pulsar）。
export interface EquipmentCatalogItem {
  name: string
  aliases: string[]
}

// 公共器具目录（规范名 + 别名），按类别给下拉直接选 / 模糊搜索；与「我的器具」合并展示。
export function getEquipmentCatalog(): Promise<Record<EquipmentCategory, EquipmentCatalogItem[]>> {
  return apiFetch('/equipment/catalog')
}

export function createEquipment(body: EquipmentInput): Promise<EquipmentProfile> {
  return apiFetch('/equipment', { method: 'POST', body: JSON.stringify(body) })
}

export function updateEquipment(id: string, body: EquipmentInput): Promise<EquipmentProfile> {
  return apiFetch(`/equipment/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) })
}

export function deleteEquipment(id: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/equipment/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// 设为该类别默认项；后端自动取消同类别其余默认。
export function setDefaultEquipment(id: string): Promise<EquipmentProfile> {
  return updateEquipment(id, { is_default: true })
}
