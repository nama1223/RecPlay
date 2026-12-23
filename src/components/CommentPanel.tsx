import { useState } from 'react'
import { RecComment } from '../types'
import { getCommentAuthorId, getCommentName, setCommentName } from '../hooks/useComments'
import { formatTime } from '../utils/timeFormat'
import { confirmDialog } from './dialog'

interface Props {
  comments: RecComment[]
  currentTime: number
  isAdmin: boolean
  error: string
  selectedId: string | null
  onPost: (input: { time: number; name: string; text: string }) => Promise<void>
  onUpdate: (commentId: string, input: { name: string; text: string }) => Promise<void>
  onDelete: (commentId: string) => void
  onJump: (comment: RecComment) => void
}

/** コメント修正フォーム（ポップアップと一覧で共用） */
export function CommentEditForm({ comment, onSave, onCancel }: {
  comment: RecComment
  onSave: (input: { name: string; text: string }) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName] = useState(comment.name)
  const [text, setText] = useState(comment.text)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    if (!text.trim() || saving) return
    setSaving(true)
    try { await onSave({ name, text }) } catch { /* エラーはパネル上部に表示される */ } finally { setSaving(false) }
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
  const [posting, setPosting] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const authorId = getCommentAuthorId()

  const submit = async () => {
    if (!text.trim() || posting) return
    setPosting(true)
    try {
      await onPost({ time: currentTime, name, text })
      setCommentName(name)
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
            onClick={() => onJump(c)}
          >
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
