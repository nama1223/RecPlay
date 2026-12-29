import { useCallback, useEffect, useRef, useState } from 'react'
import { RecComment } from '../types'
import { WORKER_URL } from '../config'
import { normalizeCommentColor, clampCommentOpacity } from '../utils/commentColor'

const AUTHOR_KEY = 'recplay_comment_author_id'
const NAME_KEY = 'recplay_comment_name'
const COLOR_KEY = 'recplay_comment_color'
const OPACITY_KEY = 'recplay_comment_opacity'
const POLL_INTERVAL = 10_000 // 区間同期と同じ間隔

/** 削除・修正用の投稿者識別（端末ごとのID。ログインは団体名で個人識別が無いため） */
export function getCommentAuthorId(): string {
  let id = localStorage.getItem(AUTHOR_KEY) ?? ''
  if (!id) {
    id = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12)
    localStorage.setItem(AUTHOR_KEY, id)
  }
  return id
}
export function getCommentName(): string { return localStorage.getItem(NAME_KEY) ?? '' }
export function setCommentName(name: string) { localStorage.setItem(NAME_KEY, name) }

/** 自分の前回の色・濃さ指定（次回投稿欄の初期値） */
export function getCommentColorPref(): { color: string; opacity: number } {
  return {
    color: normalizeCommentColor(localStorage.getItem(COLOR_KEY)),
    opacity: clampCommentOpacity(
      localStorage.getItem(OPACITY_KEY) === null ? undefined : Number(localStorage.getItem(OPACITY_KEY)),
    ),
  }
}
export function setCommentColorPref(color: string, opacity: number) {
  localStorage.setItem(COLOR_KEY, normalizeCommentColor(color))
  localStorage.setItem(OPACITY_KEY, String(clampCommentOpacity(opacity)))
}

/** 管理者（合言葉保持者）かどうか。合言葉は管理者ログイン時に sessionStorage へ入る */
export function getAdminPassword(): string {
  return sessionStorage.getItem('adminPassword') ?? ''
}

function adminHeaders(): Record<string, string> {
  const pw = getAdminPassword()
  return pw ? { Authorization: `Bearer ${pw}` } : {}
}

async function fetchComments(fileKey: string): Promise<RecComment[]> {
  const r = await fetch(`${WORKER_URL}/comments?file=${encodeURIComponent(fileKey)}&v=${Date.now()}`, { cache: 'no-store' })
  if (!r.ok) throw new Error(`コメントの取得に失敗 (HTTP ${r.status})`)
  const j = await r.json()
  return Array.isArray(j?.comments) ? j.comments : []
}

/**
 * コメントの取得・投稿・修正・削除。
 * 他端末の投稿は区間同期と同じ10秒ポーリングで取り込む（再生・コメントモード中のみ）。
 * 自分の投稿・修正・削除はサーバー応答の一覧で即座に画面へ反映する。
 */
export function useComments(fileKey: string | null, fileLoadCounter: number, active: boolean) {
  const [comments, setComments] = useState<RecComment[]>([])
  const [error, setError] = useState('')
  const jsonRef = useRef('')

  const apply = useCallback((list: RecComment[]) => {
    const sorted = [...list].sort((a, b) => a.time - b.time || a.createdAt - b.createdAt)
    jsonRef.current = JSON.stringify(sorted)
    setComments(sorted)
  }, [])

  // ファイルが変わったら読み直す
  useEffect(() => {
    setComments([])
    jsonRef.current = ''
    setError('')
    if (!fileKey) return
    let cancelled = false
    fetchComments(fileKey)
      .then(list => { if (!cancelled) apply(list) })
      .catch(() => { /* 取得失敗時は空のまま（次回ポーリングで再試行） */ })
    return () => { cancelled = true }
  }, [fileKey, fileLoadCounter, apply])

  // ポーリング（再生・コメントモードで有効な間だけ、タブ非表示では止める）
  useEffect(() => {
    if (!fileKey || !active) return
    let cancelled = false
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const list = await fetchComments(fileKey)
        if (cancelled) return
        const sorted = [...list].sort((a, b) => a.time - b.time || a.createdAt - b.createdAt)
        if (JSON.stringify(sorted) !== jsonRef.current) apply(sorted)
      } catch { /* 次回に再試行 */ }
    }
    const timer = setInterval(check, POLL_INTERVAL)
    const onVisibility = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [fileKey, active, apply])

  const post = useCallback(async (input: { time: number; name: string; text: string; color: string; opacity: number }) => {
    if (!fileKey) return
    setError('')
    try {
      const r = await fetch(`${WORKER_URL}/comments?file=${encodeURIComponent(fileKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, authorId: getCommentAuthorId() }),
      })
      if (!r.ok) throw new Error(`コメントの投稿に失敗 (HTTP ${r.status})`)
      const j = await r.json()
      apply(Array.isArray(j?.comments) ? j.comments : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'コメントの投稿に失敗しました')
      throw e
    }
  }, [fileKey, apply])

  const remove = useCallback(async (commentId: string) => {
    if (!fileKey) return
    setError('')
    try {
      const r = await fetch(
        `${WORKER_URL}/comments?file=${encodeURIComponent(fileKey)}&id=${encodeURIComponent(commentId)}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json', ...adminHeaders() },
          body: JSON.stringify({ authorId: getCommentAuthorId() }),
        },
      )
      if (r.status === 401) throw new Error('このコメントは削除できません')
      if (!r.ok) throw new Error(`コメントの削除に失敗 (HTTP ${r.status})`)
      const j = await r.json()
      apply(Array.isArray(j?.comments) ? j.comments : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'コメントの削除に失敗しました')
    }
  }, [fileKey, apply])

  const update = useCallback(async (commentId: string, input: { name: string; text: string; color: string; opacity: number }) => {
    if (!fileKey) return
    setError('')
    try {
      const r = await fetch(
        `${WORKER_URL}/comments?file=${encodeURIComponent(fileKey)}&id=${encodeURIComponent(commentId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...adminHeaders() },
          body: JSON.stringify({ ...input, authorId: getCommentAuthorId() }),
        },
      )
      if (r.status === 401) throw new Error('このコメントは修正できません')
      if (!r.ok) throw new Error(`コメントの修正に失敗 (HTTP ${r.status})`)
      const j = await r.json()
      apply(Array.isArray(j?.comments) ? j.comments : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'コメントの修正に失敗しました')
      throw e
    }
  }, [fileKey, apply])

  return { comments, commentError: error, post, remove, update }
}
