import { useState } from 'react'
import { RecComment } from '../types'
import {
  getCommentAuthorId, getCommentName, setCommentName,
  getCommentColorPref, setCommentColorPref,
} from '../hooks/useComments'
import {
  COMMENT_COLOR_PRESETS, commentColor, commentOpacity, commentForeground,
  commentSwatchStyle, commentItemStyle, effectiveOpacity, rgba,
} from '../utils/commentColor'
import { formatTime } from '../utils/timeFormat'
import { confirmDialog } from './dialog'

interface Props {
  comments: RecComment[]
  currentTime: number
  isAdmin: boolean
  error: string
  selectedId: string | null
  onPost: (input: { time: number; name: string; text: string; color: string; opacity: number }) => Promise<void>
  onUpdate: (commentId: string, input: { name: string; text: string; color: string; opacity: number }) => Promise<void>
  onDelete: (commentId: string) => void
  onJump: (comment: RecComment) => void
}

/** 色と濃さの指定（投稿欄・修正欄で共用）。透過するのは目印の塗りだけで、縁取りは不透明のまま残る */
export function CommentColorPicker({ color, opacity, onChange }: {
  color: string
  opacity: number
  onChange: (color: string, opacity: number) => void
}) {
  const percent = Math.round(opacity * 100)
  return (
    <div className="comment-color-row">
      <span className="comment-color-label">色</span>
      <span className="comment-color-presets">
        {COMMENT_COLOR_PRESETS.map(preset => (
          <button
            key={preset.color}
            type="button"
            className={`comment-color-preset${color === preset.color ? ' active' : ''}`}
            style={{ background: rgba(preset.color, effectiveOpacity(opacity)) }}
            title={preset.label}
            aria-label={`色：${preset.label}`}
            aria-pressed={color === preset.color}
            onClick={() => onChange(preset.color, opacity)}
          />
        ))}
      </span>
      <input
        type="color"
        className="comment-color-input"
        value={color}
        onChange={e => onChange(e.target.value, opacity)}
        aria-label="色を自由に選ぶ"
        title="色を自由に選ぶ"
      />
      <label className="comment-opacity-label">
        濃さ
        <input
          type="range"
          className="comment-opacity-range"
          min={15}
          max={100}
          step={5}
          value={percent}
          onChange={e => onChange(color, Number(e.target.value) / 100)}
          aria-label="目印の濃さ（不透明度）"
        />
        <span className="comment-opacity-value">{percent}%</span>
      </label>
      <span
        className="comment-color-preview"
        style={{
          background: rgba(color, effectiveOpacity(opacity)),
          color: commentForeground(color, opacity),
        }}
        aria-hidden="true"
      >
        💬
      </span>
    </div>
  )
}

/** コメント修正フォーム（ポップアップと一覧で共用） */
export function CommentEditForm({ comment, onSave, onCancel }: {
  comment: RecComment
  onSave: (input: { name: string; text: string; color: string; opacity: number }) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName] = useState(comment.name)
  const [text, setText] = useState(comment.text)
  // 色指定なしの既存コメントは従来の黄色・不透明から始まる
  const [color, setColor] = useState(() => commentColor(comment))
  const [opacity, setOpacity] = useState(() => commentOpacity(comment))
  const [saving, setSaving] = useState(false)
  const save = async () => {
    if (!text.trim() || saving) return
    setSaving(true)
    try { await onSave({ name, text, color, opacity }) } catch { /* エラーはパネル上部に表示される */ } finally { setSaving(false) }
  }
  return (
    <div className="comment-edit" onClick={e => e.stopPropagation()}>
      <input
        className="comment-input comment-name"
        value={name}
        onChange={e => setName(e.target.value)}
        placeholder="名前（空欄可）"
        maxLength={40}
        aria-label="名前（空欄可）"
      />
      <textarea
        className="comment-input comment-text"
        value={text}
        onChange={e => setText(e.target.value)}
        placeholder="コメントを書く"
        maxLength={500}
        rows={2}
        aria-label="コメント本文"
        autoFocus
      />
      <CommentColorPicker
        color={color}
        opacity={opacity}
        onChange={(c, o) => { setColor(c); setOpacity(o) }}
      />
      <div className="comment-edit-btns">
        <button className="comment-btn primary" onClick={save} disabled={!text.trim() || saving}>
          {saving ? '保存中…' : '保存'}
        </button>
        <button className="comment-btn" onClick={onCancel} disabled={saving}>キャンセル</button>
      </div>
    </div>
  )
}

/**
 * コメントモードの下部パネル。
 * 投稿位置は再生位置に追随する（再生位置をいじると投稿位置も動く）。
 * 一覧は時系列（曲内の位置順）で、タップでその位置へジャンプする。
 */
export function CommentPanel({ comments, currentTime, isAdmin, error, selectedId, onPost, onUpdate, onDelete, onJump }: Props) {
  const [name, setName] = useState(() => getCommentName())
  const [text, setText] = useState('')
  const [colorPref, setColorPref] = useState(() => getCommentColorPref())
  const [posting, setPosting] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const authorId = getCommentAuthorId()

  const submit = async () => {
    if (!text.trim() || posting) return
    setPosting(true)
    try {
      await onPost({ time: currentTime, name, text, color: colorPref.color, opacity: colorPref.opacity })
      setCommentName(name)
      setCommentColorPref(colorPref.color, colorPref.opacity)
      setText('')
    } catch { /* エラーはパネル上部に表示される */ } finally {
      setPosting(false)
    }
  }

  return (
    <div className="comments-panel">
      <div className="comments-title">💬 コメント</div>
      {error && <div className="comments-error">{error}</div>}
      <div className="comment-form">
        <div className="comment-form-row">
          <span className="comment-pos" title="投稿位置は再生位置に追随します">
            {formatTime(currentTime)}
          </span>
          <input
            className="comment-input comment-name"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="名前（空欄可）"
            maxLength={40}
            aria-label="名前（空欄可）"
          />
        </div>
        <div className="comment-form-row">
          <textarea
            className="comment-input comment-text"
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder="コメントを書く"
            maxLength={500}
            rows={2}
            aria-label="コメント本文"
          />
          <button
            className="comment-btn primary comment-submit"
            onClick={submit}
            disabled={!text.trim() || posting}
          >
            {posting ? '送信中…' : '送信'}
          </button>
        </div>
        <CommentColorPicker
          color={colorPref.color}
          opacity={colorPref.opacity}
          onChange={(color, opacity) => {
            setColorPref({ color, opacity })
            setCommentColorPref(color, opacity)
          }}
        />
        <div className="comment-note">
          投稿位置は再生位置に追随します。再生位置を動かしてから送信してください。
        </div>
      </div>

      <div className="comment-list">
        {comments.length === 0 && (
          <div className="comment-empty">まだコメントはありません</div>
        )}
        {comments.map(c => (
          <div
            key={c.id}
            className={`comment-item${c.id === selectedId ? ' selected' : ''}`}
            style={commentItemStyle(c, c.id === selectedId)}
            onClick={() => onJump(c)}
          >
            <span className="comment-swatch" style={commentSwatchStyle(c)} aria-hidden="true" />
            <span className="comment-item-time">{formatTime(c.time)}</span>
            <span className="comment-item-body">
              {c.name && <span className="comment-item-name">{c.name}：</span>}
              {c.text}
              {c.updatedAt && <span className="comment-edited">（修正済み）</span>}
              {editingId === c.id && (
                <CommentEditForm
                  comment={c}
                  onSave={async input => { await onUpdate(c.id, input); setEditingId(null) }}
                  onCancel={() => setEditingId(null)}
                />
              )}
            </span>
            {(c.authorId === authorId || isAdmin) && editingId !== c.id && (
              <button
                className="comment-btn tiny comment-edit-btn"
                onClick={e => { e.stopPropagation(); setEditingId(c.id) }}
              >
                修正
              </button>
            )}
            {(c.authorId === authorId || isAdmin) && (
              <button
                className="comment-btn tiny danger comment-delete"
                onClick={async e => {
                  e.stopPropagation()
                  if (await confirmDialog('このコメントを削除しますか？')) onDelete(c.id)
                }}
              >
                削除
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
