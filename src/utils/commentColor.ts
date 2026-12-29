import type { CSSProperties } from 'react'
import type { RecComment } from '../types'

/** 色指定なしの既存コメントの従来表示（不透明な明るい黄色） */
export const DEFAULT_COMMENT_COLOR = '#ffd60a'
export const DEFAULT_COMMENT_OPACITY = 1
/**
 * 描画時の不透明度の下限。指定がこれより低くても塗りはここまでしか薄くならない。
 * さらに黒縁と白リングは常に不透明なので、目印が完全に見えなくなることはない。
 */
export const MIN_RENDER_OPACITY = 0.18

export const COMMENT_COLOR_PRESETS: { label: string; color: string }[] = [
  { label: '黄', color: '#ffd60a' },
  { label: '橙', color: '#ff8c42' },
  { label: '桃', color: '#ff5d8f' },
  { label: '紫', color: '#9b5de5' },
  { label: '青', color: '#4361ee' },
  { label: '水色', color: '#00c2d1' },
  { label: '緑', color: '#7ed321' },
  { label: '白', color: '#f8f9fa' },
]

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export function isValidCommentColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value)
}

export function normalizeCommentColor(value: unknown, fallback = DEFAULT_COMMENT_COLOR): string {
  return isValidCommentColor(value) ? value.toLowerCase() : fallback
}

export function clampCommentOpacity(value: unknown, fallback = DEFAULT_COMMENT_OPACITY): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(1, Math.max(0, n))
}

export function commentColor(comment: Pick<RecComment, 'color'>): string {
  return normalizeCommentColor(comment.color)
}

export function commentOpacity(comment: Pick<RecComment, 'opacity'>): number {
  return clampCommentOpacity(comment.opacity)
}

/** 実際に塗る不透明度（視認性の下限つき） */
export function effectiveOpacity(opacity: number): number {
  return Math.max(clampCommentOpacity(opacity), MIN_RENDER_OPACITY)
}

function hexToRgb(hex: string): [number, number, number] {
  const h = normalizeCommentColor(hex).slice(1)
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/**
 * 目印の中の文字・ドットの色。暗い背景（#12122c 相当）の上に塗った見た目の明るさで決めるので、
 * 薄くした色では白、濃い明るい色では黒になる。
 */
export function commentForeground(color: string, opacity: number): string {
  const [r, g, b] = hexToRgb(color)
  const a = effectiveOpacity(opacity)
  const blend = (v: number, bg: number) => v * a + bg * (1 - a)
  const luminance = (0.299 * blend(r, 18) + 0.587 * blend(g, 18) + 0.114 * blend(b, 44)) / 255
  return luminance > 0.55 ? '#111' : '#fff'
}

/**
 * ふきだし／帯目印の塗り。透過するのは塗りだけで、黒縁・白リングは不透明を維持する。
 * 選択中は従来どおり赤（CSS 側）に任せるため、ここでは何も返さない。
 */
export function commentMarkerStyle(
  comment: Pick<RecComment, 'color' | 'opacity'>,
  selected: boolean,
): CSSProperties {
  if (selected) return {}
  const color = commentColor(comment)
  const opacity = commentOpacity(comment)
  return {
    background: rgba(color, effectiveOpacity(opacity)),
    color: commentForeground(color, opacity),
    borderColor: '#111',
    boxShadow: '0 0 0 1.5px #fff, 0 1px 4px rgba(0,0,0,0.65)',
  }
}

/** 一覧・ポップアップの色見本（塗りは指定の濃さ、縁は不透明） */
export function commentSwatchStyle(comment: Pick<RecComment, 'color' | 'opacity'>): CSSProperties {
  const color = commentColor(comment)
  return {
    background: rgba(color, effectiveOpacity(commentOpacity(comment))),
    borderColor: '#111',
    boxShadow: '0 0 0 1px #fff',
  }
}

/** 一覧行の色付け。左端の帯は不透明な指定色、背景は薄い色味。選択中は背景を CSS の選択色に任せる */
export function commentItemStyle(
  comment: Pick<RecComment, 'color' | 'opacity'>,
  selected: boolean,
): CSSProperties {
  const color = commentColor(comment)
  const style: CSSProperties = { borderLeft: `4px solid ${color}` }
  if (!selected) {
    style.background = rgba(color, effectiveOpacity(commentOpacity(comment)) * 0.16)
  }
  return style
}
