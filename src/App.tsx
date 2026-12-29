import { useCallback, useEffect, useRef, useState } from 'react'
import { useAudioPlayer } from './hooks/useAudioPlayer'
import { useSections } from './hooks/useSections'
import { useSeekBar } from './hooks/useSeekBar'
import { useSettings } from './hooks/useSettings'
import { useWaveform } from './hooks/useWaveform'
import { useSectionSync } from './hooks/useSectionSync'
import { useComments, getCommentAuthorId, getAdminPassword } from './hooks/useComments'
import { CommentPanel, CommentEditForm } from './components/CommentPanel'
import { OrgInfo, getStoredOrgs, storeOrg } from './hooks/useOrgAuth'
import { computeWaveform, serializeWaveform, getWaveformResumeInfo, clearWaveformResume } from './utils/waveformCompute'
import { normalizeFile, NormPhase, NORMALIZE_TARGET_LEVEL, restoreSampleRate44to48, normalizeAllSections } from './utils/normalize'
import { SeekBar } from './components/SeekBar/SeekBar'
import { PlaybackControls } from './components/Controls/PlaybackControls'
import { SectionList } from './components/Sections/SectionList'
import { ModeSelector } from './components/ModeSelector'
import { SettingsPanel } from './components/SettingsPanel'
import { AuthPage } from './components/AuthPage'
import { FileListPage } from './components/FileListPage'
import { AdminPage } from './components/AdminPage'
import { DialogHost, showToast, confirmDialog } from './components/dialog'
import { formatTime } from './utils/timeFormat'
import { commentSwatchStyle } from './utils/commentColor'
import { AppMode, Section, RecComment, ZOOM_LEVELS } from './types'
import { R2_PUBLIC_URL, WORKER_URL, buildWorkerAudioUrl } from './config'
import './App.css'

type Screen = 'auth' | 'files' | 'admin' | 'player'

function keyFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    // Worker audio URL: .../audio?key=...
    if (parsed.pathname.endsWith('/audio')) {
      return parsed.searchParams.get('key')
    }
    // R2 public URL (legacy / direct link)
    const base = R2_PUBLIC_URL.replace(/\/$/, '')
    if (base) {
      const decoded = decodeURIComponent(url)
      if (decoded.startsWith(base + '/')) return decoded.slice(base.length + 1)
    }
    return null
  } catch {
    return null
  }
}

export default function App() {
  const [screen, _setScreen] = useState<Screen>('auth')

  // History APIを利用してAndroidの「戻る」ボタンに対応する
  const setScreen = useCallback((newScreen: Screen, replace = false) => {
    _setScreen(newScreen)
    if (replace) {
      window.history.replaceState({ screen: newScreen }, '')
    } else {
      window.history.pushState({ screen: newScreen }, '')
    }
  }, [])

  useEffect(() => {
    // 初期状態を登録
    window.history.replaceState({ screen: 'auth' }, '')
    const onPopState = (e: PopStateEvent) => {
      if (e.state && e.state.screen) {
        _setScreen(e.state.screen)
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const [org, setOrg] = useState<OrgInfo | null>(null)
  const [mode, setMode] = useState<AppMode>('play')
  const [fileLoaded, setFileLoaded] = useState(false)
  const [fileName, setFileName] = useState('')
  const [fileKey, setFileKey] = useState<string | null>(null)
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null)
  // Incremented on every file selection (even same file) to force useSectionSync re-fetch
  const [fileLoadCounter, setFileLoadCounter] = useState(0)
  // { id, seq } — seq increments each tap so repeated taps on the same label still trigger scroll
  const [scrollTarget, setScrollTarget] = useState<{ id: string; seq: number } | null>(null)

  // ── チュートリアル連携（橋渡し） ──────────────────────────────────
  // ページID: files=ファイル一覧 / player=再生 / player-edit=編集 / player-comment=コメント / player-settings=設定
  const screenRef = useRef(screen)
  screenRef.current = screen
  const modeRef = useRef(mode)
  modeRef.current = mode
  const orgRef = useRef(org)
  orgRef.current = org
  useEffect(() => {
    ;(window as unknown as { NamaTutorialBridge?: unknown }).NamaTutorialBridge = {
      navigate: (id: string) => {
        if (id === 'files') {
          if (orgRef.current) setScreen('files')
        } else if (id === 'player' || id === 'player-edit' || id === 'player-comment' || id === 'player-settings') {
          setScreen('player')
          setMode(id === 'player-edit' ? 'edit' : id === 'player-comment' ? 'comment' : id === 'player-settings' ? 'settings' : 'play')
        }
      },
      currentPage: () => {
        const s = screenRef.current
        if (s !== 'player') return s
        const m = modeRef.current
        return m === 'edit' ? 'player-edit' : m === 'comment' ? 'player-comment' : m === 'settings' ? 'player-settings' : 'player'
      },
      snapshotKeys: () => ['recplay_settings'],
    }
  }, [setScreen])

  const {
    audioRef, currentTime, duration, isPlaying, src,
    togglePlayPause, seek, skip, playSection,
    loadFile, loadUrl, setExcludedZones, setSkipExcluded,
    playbackRate, changePlaybackRate,
  } = useAudioPlayer()

  const { sections, addSection, updateSection, deleteSection, toggleExclude, importSections, reorderSections, undo, redo, undoCount, redoCount } = useSections()
  const { zoomIndex, zoomIn, zoomOut, secondsPerRow, numRows, initZoom } = useSeekBar(duration)
  const { settings, updateSettings } = useSettings()
  const { samples: waveformSamples, setSamples: setWaveformSamples, hasStored: waveformStored, peakLevel: waveformPeakLevel, setPeakLevel: setWaveformPeakLevel } = useWaveform(src, duration, fileKey)
  const [waveformGenerating, setWaveformGenerating] = useState(false)
  const [waveformGenPct, setWaveformGenPct] = useState(0)
  const [waveMenuOpen, setWaveMenuOpen] = useState(false)
  const waveMenuRef = useRef<HTMLDivElement>(null)
  const [normalizing, setNormalizing] = useState(false)
  const [normPct, setNormPct] = useState(0)
  const [normPhase, setNormPhase] = useState<NormPhase>('encode')
  const [normAllActive, setNormAllActive] = useState(false)
  const onRemoteUpdate = useCallback((secs: Section[]) => importSections(secs), [importSections])
  const { lastSyncedAt, isDirty } = useSectionSync(fileKey, fileLoadCounter, mode, sections, onRemoteUpdate)
  const { comments, commentError, post: postComment, remove: removeComment, update: updateComment } =
    useComments(fileKey, fileLoadCounter, mode === 'play' || mode === 'comment' || mode === 'edit')
  const isAdmin = !!getAdminPassword()
  // ポップアップ表示中のコメント（近接まとめの場合は複数）。内容は最新の一覧から引く
  const [popupCommentIds, setPopupCommentIds] = useState<string[]>([])
  const [editingPopupId, setEditingPopupId] = useState<string | null>(null)
  const popupComments = popupCommentIds
    .map((id) => comments.find((c) => c.id === id))
    .filter((c): c is RecComment => !!c)
  const toggleCommentPopup = useCallback((cluster: RecComment[]) => {
    const ids = cluster.map((c) => c.id)
    setPopupCommentIds((prev) =>
      prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? [] : ids)
    setEditingPopupId(null)
    if (cluster[0]) seek(cluster[0].time)
  }, [seek])
  const jumpToComment = useCallback((c: RecComment) => {
    seek(c.time)
    setPopupCommentIds([c.id])
    setEditingPopupId(null)
  }, [seek])

  // ── ?id= または ?url= パラメータ → 自動ログイン & 直接プレーヤー ──────────────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const idParam = params.get('id')
    const urlParam = params.get('url')
    if (!idParam && !urlParam) return

    const handleKey = (key: string | null, fallbackUrl?: string) => {
      const orgId = key?.split('/')[0]
      const audioUrl = key ? buildWorkerAudioUrl(key) : (fallbackUrl ?? '')
      // タイムスタンプとファイル名の分離（_以降がファイル名）
      const fileName = key ? key.split('/').pop()?.split('_').slice(1).join('_') ?? key : (fallbackUrl?.split('/').pop() ?? '')

      const openPlayer = (detectedOrg?: OrgInfo) => {
        loadUrl(audioUrl)
        setFileName(fileName)
        setFileKey(key)
        setFileLoaded(true)
        if (detectedOrg) setOrg(detectedOrg)
        setScreen('player', true)
      }

      if (orgId && orgId.startsWith('org_')) {
        const stored = getStoredOrgs()
        const existing = stored.find((o) => o.id === orgId)
        if (existing) {
          openPlayer(existing)
          return
        }
        fetch(`${WORKER_URL}/org?id=${orgId}`)
          .then((r) => r.ok ? r.json() : null)
          .then((data) => {
            const detectedOrg: OrgInfo | undefined = data ? { id: data.id, name: data.name } : undefined
            if (detectedOrg) storeOrg(detectedOrg)
            openPlayer(detectedOrg)
          })
          .catch(() => openPlayer())
      } else {
        openPlayer()
      }
    }

    if (idParam) {
      fetch(`${WORKER_URL}/resolve?id=${idParam}`)
        .then(r => r.ok ? r.json() : { key: null })
        .then(data => {
          if (data.key) {
            handleKey(data.key)
          } else {
            showToast('ファイルが見つかりません（削除されたかURLが無効です）')
          }
        })
        .catch(() => showToast('通信エラーが発生しました'))
    } else if (urlParam) {
      const decoded = decodeURIComponent(urlParam)
      const key = keyFromUrl(decoded)
      handleKey(key, decoded)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (duration > 0) initZoom(duration)
  }, [duration, initZoom])

  // ── Space キーで再生/停止 ────────────────────────────────────────────────
  const togglePlayPauseRef = useRef(togglePlayPause)
  useEffect(() => { togglePlayPauseRef.current = togglePlayPause }, [togglePlayPause])

  useEffect(() => {
    if (screen !== 'player') return
    const handler = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return
      e.preventDefault()
      togglePlayPauseRef.current()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [screen])

  useEffect(() => {
    const excluded = sections.filter((s) => s.isExcluded).map((s) => ({ start: s.startTime, end: s.endTime }))
    setExcludedZones(excluded)
  }, [sections, setExcludedZones])

  useEffect(() => {
    setSkipExcluded(mode === 'play' || mode === 'comment')
  }, [mode, setSkipExcluded])

  const handleFileSelect = (url: string, key: string, name: string) => {
    loadUrl(url)
    setFileName(name)
    setFileKey(key)
    setFileLoaded(true)
    setScreen('player')
    setFileLoadCounter((c) => c + 1) // force useSectionSync re-fetch (even for same file)
    importSections([])               // clear UI immediately; sync is blocked until remote loads
  }

  // リネーム完了時：プレーヤーで開いているファイルが対象ならsrcとfileKeyを更新
  const handleRename = useCallback((oldKey: string, newKey: string, newName: string) => {
    if (fileKey === oldKey) {
      setFileKey(newKey)
      setFileName(newName)
      loadUrl(buildWorkerAudioUrl(newKey))
    }
  }, [fileKey, loadUrl])

  const handleSectionLabelClick = (id: string) => {
    setActiveSectionId(id)
    setScrollTarget((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }))
    // ラベルを押したら、その区間の冒頭へシーク位置も移動する
    const sec = sections.find((s) => s.id === id)
    if (sec) seek(sec.startTime)
  }

  const handleAddSection = () => {
    const start = currentTime
    const end = Math.min(currentTime + 30, duration || currentTime + 30)
    const id = addSection(start, end)
    setActiveSectionId(id)
  }

  const handleMarkStart = () => {
    if (!activeSectionId) return
    const sec = sections.find((s) => s.id === activeSectionId)
    if (!sec) return
    updateSection(activeSectionId, { startTime: Math.min(currentTime, sec.endTime - 0.1) })
  }

  const handleMarkEnd = () => {
    if (!activeSectionId) return
    const sec = sections.find((s) => s.id === activeSectionId)
    if (!sec) return
    updateSection(activeSectionId, { endTime: Math.max(currentTime, sec.startTime + 0.1) })
  }

  const handleGenerateWaveform = async () => {
    if (!src || !fileKey || duration <= 0) return

    const resumeKey = `wf-${fileKey}`
    const numChunks = Math.ceil(duration / 300) // 5-min chunks
    const resumeInfo = getWaveformResumeInfo(resumeKey)

    // Confirm / offer resume
    if (resumeInfo) {
      const choice = await confirmDialog(
        `前回の波形生成が ${resumeInfo.pct}% で中断されています。\n` +
        `「OK」で続きから再開、「キャンセル」で最初からやり直します。`,
        { confirmLabel: '続きから再開', cancelLabel: '最初から' }
      )
      if (!choice) clearWaveformResume(resumeKey)
    } else if (waveformStored) {
      if (!(await confirmDialog('波形データはすでに生成済みです。再生成しますか？'))) return
      clearWaveformResume(resumeKey)
    } else {
      const estMin = Math.ceil(numChunks * 8 / 60) // ~8s per chunk on average
      if (!(await confirmDialog(
        `波形を生成します（${numChunks}チャンク、目安 ${estMin} 分）。\n` +
        `途中で中断しても次回「🎵」を押すと再開できます。\n\n続けますか？`
      ))) return
    }

    setWaveformGenerating(true)
    setWaveformGenPct(resumeInfo?.pct ?? 0)
    try {
      const { samples, peakLevel } = await computeWaveform(
        src,
        duration,
        (pct, displayBins) => {
          setWaveformGenPct(pct)
          setWaveformSamples(displayBins) // live waveform display per chunk
        },
        resumeKey,
      )
      setWaveformSamples(samples)
      setWaveformPeakLevel(peakLevel > 0 ? peakLevel : null)
      // Save completed waveform (including peakLevel) to Worker
      const body = JSON.stringify(serializeWaveform(samples, duration, peakLevel))
      await fetch(`${WORKER_URL}/waveform?file=${encodeURIComponent(fileKey)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
    } catch (e) {
      showToast(`波形生成に失敗しました: ${e}`)
    } finally {
      setWaveformGenerating(false)
    }
  }

  /** Re-save waveform to Worker with an updated peakLevel (after normalization). */
  const saveWaveformPeakToWorker = useCallback(async (peak: number) => {
    if (!fileKey || !waveformSamples) return
    const body = JSON.stringify(serializeWaveform(waveformSamples, duration, peak))
    await fetch(`${WORKER_URL}/waveform?file=${encodeURIComponent(fileKey)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => {}) // best-effort
  }, [fileKey, waveformSamples, duration])

  const handleNormalizeFile = async () => {
    if (!src || !fileKey || !waveformPeakLevel || duration <= 0) return
    setWaveMenuOpen(false)

    // Compute gain and show preview
    const rawGain = NORMALIZE_TARGET_LEVEL / waveformPeakLevel
    const gain    = Math.min(rawGain, 20)
    const gainDb  = 20 * Math.log10(gain)
    const peakDb  = 20 * Math.log10(waveformPeakLevel)
    const isCapped = rawGain > 20
    const alreadyNorm = gainDb < 0.1

    let gainLine: string
    if (alreadyNorm) {
      gainLine = `→ すでにノーマライズ済みです（変化なし）`
    } else if (isCapped) {
      gainLine = `→ 音量が非常に小さいため上限 +26.0 dB（20倍）を適用します`
    } else {
      gainLine = `→ +${gainDb.toFixed(1)} dB（${gain.toFixed(2)}倍）アップします`
    }

    const estMin = Math.ceil(duration / 300 * 8 / 60)
    if (!(await confirmDialog(
      `ファイル全体をノーマライズして R2 を上書きします。\n\n` +
      `現在のピーク: ${peakDb.toFixed(1)} dBFS\n${gainLine}\n\n` +
      `目安: ${estMin} 分程度\n続けますか？`
    ))) return

    setNormalizing(true)
    setNormPct(0)
    try {
      await normalizeFile(src, duration, fileKey, waveformPeakLevel, (pct, phase) => {
        setNormPct(pct)
        setNormPhase(phase)
      })
      // Update peakLevel to TARGET_LEVEL so re-normalize doesn't over-amplify
      setWaveformPeakLevel(NORMALIZE_TARGET_LEVEL)
      await saveWaveformPeakToWorker(NORMALIZE_TARGET_LEVEL)
      // Reload audio (cache-bust)
      const bust = src.includes('?') ? `${src}&_r=${Date.now()}` : `${src}?_r=${Date.now()}`
      loadUrl(bust)
    } catch (e) {
      showToast(`ノーマライズに失敗しました: ${e}`)
    } finally {
      setNormalizing(false)
    }
  }

  const handleRestore44to48 = async () => {
    if (!src || !fileKey || duration <= 0) return
    setWaveMenuOpen(false)

    const RATIO = 44100 / 48000  // ≈ 0.9188
    const newDur = Math.round(duration * RATIO)
    const fmt = (s: number) => `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m${Math.floor(s % 60)}s`

    if (!(await confirmDialog(
      `44.1kHz誤エンコードされたファイルを48kHzに修復します。\n\n` +
      `現在の長さ: ${fmt(duration)}\n` +
      `修復後の長さ: ${fmt(newDur)}（約 ${(RATIO * 100).toFixed(1)}% に縮小）\n\n` +
      `区間の開始・終了位置も同じ比率で縮小されます。\n` +
      `※ すでに正しい48kHzのファイルに実行すると壊れます。\n\n続けますか？`
    ))) return

    setNormalizing(true)
    setNormPct(0)
    setNormPhase('encode')
    try {
      await restoreSampleRate44to48(src, duration, fileKey, (pct, phase) => {
        setNormPct(pct)
        setNormPhase(phase)
      })
      // Scale all section times by 44100/48000
      importSections(sections.map((s) => ({
        ...s,
        startTime: Math.round(s.startTime * RATIO * 1000) / 1000,
        endTime:   Math.round(s.endTime   * RATIO * 1000) / 1000,
      })))
      // Reload audio (cache-bust)
      const bust = src.includes('?') ? `${src}&_r=${Date.now()}` : `${src}?_r=${Date.now()}`
      loadUrl(bust)
    } catch (e) {
      showToast(`修復に失敗しました: ${e}`)
    } finally {
      setNormalizing(false)
    }
  }

  /** Called by SectionItem after section normalize completes. */
  const handleSectionNormalized = useCallback(() => {
    setWaveformPeakLevel(NORMALIZE_TARGET_LEVEL)
    saveWaveformPeakToWorker(NORMALIZE_TARGET_LEVEL)
    // Clear stale waveform — amplitude changed; user can regenerate with 🎵
    setWaveformSamples(null)
    // Reload audio (cache-bust)
    if (src) {
      const bust = src.includes('?') ? `${src}&_r=${Date.now()}` : `${src}?_r=${Date.now()}`
      loadUrl(bust)
    }
  }, [saveWaveformPeakToWorker, src, loadUrl, setWaveformSamples])

  /** Called from SectionList's "normalize all play sections" button. */
  const handleNormalizeAll = useCallback(async () => {
    if (!src || !fileKey || duration <= 0) return
    const playSections = sections.filter((s) => !s.isExcluded)
    if (playSections.length === 0) { showToast('再生区間がありません'); return }
    if (!(await confirmDialog(
      `全ての再生区間（${playSections.length} 件）のピークを個別に検出し、\n` +
      `1回のエンコードでまとめてノーマライズします。\n\n続けますか？`
    ))) return

    setNormAllActive(true)
    setNormPct(0)
    setNormPhase('scan')
    setNormalizing(true)
    try {
      await normalizeAllSections(src, duration, fileKey, sections, (pct, phase) => {
        setNormPct(pct)
        setNormPhase(phase)
      })
      setWaveformPeakLevel(NORMALIZE_TARGET_LEVEL)
      await saveWaveformPeakToWorker(NORMALIZE_TARGET_LEVEL)
      // Clear stale waveform — amplitudes changed; user can regenerate with 🎵
      setWaveformSamples(null)
      // Reload audio (cache-bust)
      const bust = src.includes('?') ? `${src}&_r=${Date.now()}` : `${src}?_r=${Date.now()}`
      loadUrl(bust)
    } catch (e) {
      showToast(`ノーマライズに失敗しました: ${e}`)
    } finally {
      setNormAllActive(false)
      setNormalizing(false)
    }
  }, [src, fileKey, duration, sections, saveWaveformPeakToWorker, setWaveformSamples, loadUrl])

  // Close wave menu when clicking outside
  useEffect(() => {
    if (!waveMenuOpen) return
    const handler = (e: MouseEvent) => {
      if (waveMenuRef.current && !waveMenuRef.current.contains(e.target as Node)) {
        setWaveMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [waveMenuOpen])

  const handleLogout = () => {
    sessionStorage.removeItem('adminPassword')
    setOrg(null)
    setScreen('auth')
    setFileLoaded(false)
    setFileName('')
    setFileKey(null)
    importSections([])
  }

  // ── レンダー ──────────────────────────────────────────────────────────────
  // <audio> はFragmentの先頭に固定し、画面遷移でも同じDOM要素を使い続ける。
  // 親要素が変わるとReactが要素を作り直し、useEffectで登録したリスナーが失われるため。
  return (
    <>
      <audio ref={audioRef} src={src ?? undefined} preload="metadata" />
      <DialogHost />

      {screen === 'auth' && (
        <AuthPage
          onAuth={(o) => { setOrg(o); setScreen('files') }}
          onAdmin={() => setScreen('admin')}
        />
      )}

      {screen === 'admin' && <AdminPage onLogout={handleLogout} />}

      {screen === 'files' && org && (
        <FileListPage
          org={org}
          onFileSelect={handleFileSelect}
          onRename={handleRename}
          onLogout={handleLogout}
        />
      )}

      {screen === 'player' && (
        <div className="app">
          <header className="app-header">
            <span className="app-title">
              <div className="wave-menu-wrapper" ref={waveMenuRef}>
                <button
                  className={`waveform-gen-btn${waveformGenerating || normalizing ? ' generating' : ''}`}
                  onClick={fileKey && !waveformGenerating && !normalizing ? () => setWaveMenuOpen((v) => !v) : undefined}
                  title={fileKey ? '波形・ノーマライズメニュー' : '（ファイル未選択）'}
                  disabled={!fileKey || waveformGenerating || normalizing}
                >≡</button>
                {waveMenuOpen && (
                  <div className="wave-menu">
                    {fileKey && (
                      <button
                        className="wave-menu-item"
                        onClick={() => {
                          const parts = fileKey.split('/')
                          const orgId = parts[0]
                          const timeStr = parts[1].split('_')[0]
                          const shortId = `${orgId}-${timeStr}`
                          const url = `${location.origin}${location.pathname}?id=${shortId}&openExternalBrowser=1`
                          navigator.clipboard.writeText(url).then(() => showToast('URLをコピーしました'))
                          setWaveMenuOpen(false)
                        }}
                      >
                        🔗 ファイルURL共有
                      </button>
                    )}
                    <button className="wave-menu-item" onClick={handleGenerateWaveform}>
                      📊 波形生成{waveformStored ? '（再生成）' : ''}
                    </button>
                    <button
                      className="wave-menu-item"
                      onClick={handleNormalizeFile}
                      disabled={!waveformPeakLevel}
                      title={!waveformPeakLevel ? '先に波形を生成してください' : undefined}
                    >
                      🔊 ノーマライズ（全体）
                    </button>
                    <button
                      className="wave-menu-item"
                      onClick={handleRestore44to48}
                      title="44.1kHz誤エンコードを48kHzに修復（一時機能）"
                    >
                      🔧 44.1→48kHz修復
                    </button>
                  </div>
                )}
              </div>
              {org
                ? <button className="org-name-link" onClick={() => setScreen('files')} title="ファイル一覧へ">{org.name}</button>
                : 'RecPlay'
              }
              {waveformGenerating && <span className="waveform-gen-status"> 波形生成中... {waveformGenPct}%</span>}
              {normalizing && (
                <span className="waveform-gen-status">
                  {normPhase === 'scan' ? ' ピーク検出中...' : normPhase === 'upload' ? ' アップロード中...' : ' エンコード中...'} {normPct}%
                </span>
              )}
            </span>
            <ModeSelector mode={mode} onChange={setMode} />
          </header>

          {fileLoaded && (
            <div className="player">
              {/* file name (left) + time display (right) */}
              <div className="file-bar">
                <span className="file-name" title={fileName}>{fileName}</span>
                <div className="time-display">
                  <span className="current-time">{formatTime(currentTime)}</span>
                  <span className="time-sep">/</span>
                  <span className="total-time">{formatTime(duration)}</span>
                  {fileKey && (
                    <span
                      className={`sync-indicator${isDirty ? ' sync-dirty' : ' sync-clean'}`}
                      title={lastSyncedAt ? `最終同期: ${lastSyncedAt.toLocaleTimeString('ja-JP')}` : '未同期'}
                    >
                      ☁ {lastSyncedAt ? lastSyncedAt.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '--:--'}
                    </span>
                  )}
                </div>
              </div>

              {/* zoom controls — centered, own row */}
              <div className="zoom-row">
                <button className="zoom-btn-sm" onClick={zoomOut} disabled={zoomIndex === ZOOM_LEVELS.length - 1} title="ズームアウト">−</button>
                <span className="zoom-label-sm">{secondsPerRow >= 60 ? `${secondsPerRow / 60}分/段` : `${secondsPerRow}秒/段`}</span>
                <button className="zoom-btn-sm" onClick={zoomIn} disabled={zoomIndex === 0} title="ズームイン">＋</button>
              </div>

              <SeekBar
                currentTime={currentTime}
                duration={duration}
                secondsPerRow={secondsPerRow}
                numRows={numRows}
                sections={sections}
                mode={mode}
                waveformSamples={waveformSamples}
                activeSectionId={activeSectionId}
                onSeek={seek}
                onSectionUpdate={updateSection}
                onSectionLabelClick={handleSectionLabelClick}
                comments={comments}
                selectedCommentIds={popupCommentIds}
                onCommentClick={toggleCommentPopup}
              />

              {mode !== 'settings' && (
                <PlaybackControls
                  isPlaying={isPlaying}
                  mode={mode}
                  currentTime={currentTime}
                  sections={sections}
                  playbackRate={playbackRate}
                  onToggle={togglePlayPause}
                  onSkip={skip}
                  onSeek={seek}
                  onPlaybackRateChange={changePlaybackRate}
                  skipValues={settings.skipValues}
                  activeSectionId={activeSectionId}
                  onMarkStart={handleMarkStart}
                  onMarkEnd={handleMarkEnd}
                />
              )}

              {(mode === 'play' || mode === 'edit') && (
                <SectionList
                  sections={sections}
                  mode={mode}
                  duration={duration}
                  audioSrc={src ?? ''}
                  editAdjustValues={settings.editAdjustValues}
                  currentTime={currentTime}
                  activeSectionId={activeSectionId}
                  onPlay={playSection}
                  onUpdate={updateSection}
                  onDelete={deleteSection}
                  onToggleExclude={toggleExclude}
                  onActivate={setActiveSectionId}
                  scrollTarget={scrollTarget}
                  hasWaveform={waveformStored && !!waveformPeakLevel}
                  fileName={fileName}
                  onAddSection={handleAddSection}
                  onUndo={undo}
                  onRedo={redo}
                  undoCount={undoCount}
                  redoCount={redoCount}
                  onReorder={reorderSections}
                  onSectionNormalized={handleSectionNormalized}
                  onNormalizeAll={fileKey ? handleNormalizeAll : undefined}
                  normalizeAllActive={normAllActive}
                />
              )}

              {mode === 'comment' && fileKey && (
                <CommentPanel
                  comments={comments}
                  currentTime={currentTime}
                  isAdmin={isAdmin}
                  error={commentError}
                  selectedId={popupCommentIds[0] ?? null}
                  onPost={postComment}
                  onUpdate={updateComment}
                  onDelete={(id) => { removeComment(id); setPopupCommentIds((prev) => prev.filter((x) => x !== id)) }}
                  onJump={jumpToComment}
                />
              )}

              {popupComments.length > 0 && (
                <div className="comment-popup" role="dialog" aria-label="コメント">
                  <div className="comment-popup-head">
                    <span>💬 {formatTime(popupComments[0].time)}{popupComments.length > 1 ? ` ほか${popupComments.length - 1}件` : ''}</span>
                    <button className="comment-popup-close" onClick={() => { setPopupCommentIds([]); setEditingPopupId(null) }} aria-label="閉じる">✕</button>
                  </div>
                  {popupComments.map((c) => (
                    <div key={c.id} className="comment-popup-item">
                      <div className="comment-popup-meta">
                        <span className="comment-swatch" style={commentSwatchStyle(c)} aria-hidden="true" />
                        <span>{formatTime(c.time)}</span>
                        {c.name && <span className="comment-item-name">{c.name}</span>}
                      </div>
                      {editingPopupId === c.id ? (
                        <CommentEditForm
                          comment={c}
                          onSave={async (input) => { await updateComment(c.id, input); setEditingPopupId(null) }}
                          onCancel={() => setEditingPopupId(null)}
                        />
                      ) : (
                        <div className="comment-popup-body">
                          {c.text}
                          {c.updatedAt && <span className="comment-edited">（修正済み）</span>}
                        </div>
                      )}
                      {(c.authorId === getCommentAuthorId() || isAdmin) && editingPopupId !== c.id && (
                        <div className="comment-popup-btns">
                          <button className="comment-btn tiny" onClick={() => setEditingPopupId(c.id)}>修正</button>
                          <button
                            className="comment-btn tiny danger"
                            onClick={async () => {
                              if (await confirmDialog('このコメントを削除しますか？')) {
                                removeComment(c.id)
                                setPopupCommentIds((prev) => prev.filter((x) => x !== c.id))
                              }
                            }}
                          >削除</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {mode === 'settings' && (
                <SettingsPanel settings={settings} onUpdate={updateSettings} />
              )}
            </div>
          )}

        </div>
      )}
    </>
  )
}
