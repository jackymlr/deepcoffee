/**
 * DeepCoffee — 侧边栏定制图标组件
 * 与 lucide-react 同风格 / 同 props 习惯(size, strokeWidth, className, color)。
 * 默认值:size=20, strokeWidth=2
 *
 * 用法(AppLayout.tsx):
 *   import { MessageCircle, SlidersHorizontal, ShieldCheck } from 'lucide-react'
 *   import { BeanJar, DripperDrop, Kettle, BeansTwo, BookBean } from '@/components/CoffeeIcons'
 *
 *   const nav = [
 *     { label: 'Deepcoffee AI', icon: MessageCircle },   // 保留当前
 *     { label: '我的豆仓',      icon: BeanJar },
 *     { label: '冲煮记录',      icon: DripperDrop },
 *     { label: '我的器具',      icon: Kettle },
 *     { label: '豆仓广场',      icon: BeansTwo },
 *     { label: '知识库',        icon: BookBean },
 *     { label: '设置',          icon: SlidersHorizontal },
 *     { label: '管理后台',      icon: ShieldCheck },
 *   ]
 */
import * as React from 'react'

export interface CoffeeIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string
  strokeWidth?: number | string
}

function createIcon(children: React.ReactNode, displayName: string) {
  const Comp = React.forwardRef<SVGSVGElement, CoffeeIconProps>(
    ({ size = 20, strokeWidth = 2, color = 'currentColor', ...rest }, ref) => (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        {...rest}
      >
        {children}
      </svg>
    )
  )
  Comp.displayName = displayName
  return Comp
}

/** 我的豆仓 — 密封豆罐 */
export const BeanJar = createIcon(
  <>
    <path d="M9 2.5h6" />
    <path d="M7.5 5h9" />
    <path d="M7.5 5C6 6.3 5 8.2 5 10.2V18a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-7.8c0-2-1-3.9-2.5-5.2" />
    <ellipse cx="9.8" cy="15.8" rx="1.15" ry="1.75" transform="rotate(35 9.8 15.8)" />
    <ellipse cx="14.2" cy="16.2" rx="1.15" ry="1.75" transform="rotate(35 14.2 16.2)" />
    <ellipse cx="12" cy="12.2" rx="1.15" ry="1.75" transform="rotate(35 12 12.2)" />
  </>,
  'BeanJar'
)

/** 冲煮记录 — V60 滤杯滴滤 */
export const DripperDrop = createIcon(
  <>
    <path d="M4.5 5.5h15l-4.6 7.5H9.1z" />
    <path d="M12 15.2c1 1.1 1.5 1.9 1.5 2.8a1.5 1.5 0 1 1-3 0c0-.9.5-1.7 1.5-2.8z" />
    <path d="M7.5 21.5h9" />
  </>,
  'DripperDrop'
)

/** 我的器具 — 鹅颈手冲壶 */
export const Kettle = createIcon(
  <>
    <path d="M7.5 9.5 6 20h12L16.5 9.5" />
    <path d="M8 9.5h8" />
    <path d="M12 7.3v2.2" />
    <circle cx="12" cy="6.3" r="1" />
    <path d="M7.2 11.2C4.4 11 3.4 8 5.4 6" />
  </>,
  'Kettle'
)

/** 豆仓广场 — 双豆相聚 */
export const BeansTwo = createIcon(
  <>
    <ellipse cx="8.3" cy="9.5" rx="3.6" ry="5.2" transform="rotate(-18 8.3 9.5)" />
    <path d="M9.4 4.6c-1.6 1.4-2 2.8-1.3 4.3.7 1.4.3 2.9-1.7 4.6" />
    <ellipse cx="15.7" cy="14.5" rx="3.6" ry="5.2" transform="rotate(22 15.7 14.5)" />
    <path d="M18 10.2c-1.9 1.2-2.5 2.5-2 4 .5 1.6-.1 3-2.1 4.5" />
  </>,
  'BeansTwo'
)

/** 知识库 — 咖啡手册 */
export const BookBean = createIcon(
  <>
    <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
    <ellipse cx="12" cy="9.5" rx="2" ry="3.1" transform="rotate(32 12 9.5)" />
    <path d="M13.6 7.2c-1.2 1-1.5 1.9-1 2.7.4.8.1 1.7-1.1 2.6" />
  </>,
  'BookBean'
)
