import { Section, AppMode, RecComment } from '../../types'
import { formatTime } from '../../utils/timeFormat'
import { commentMarkerStyle, commentColor, commentOpacity, commentForeground } from '../../utils/commentColor'

export const LABEL_WIDTH = 42
export const ROW_HEIGHT = 36
/** コメント専用レーンの高さ。波形の上部に置き、シーク操作と分離する */
export const COMMENT_LANE_HEIGHT = 15
/** モードに応じた段の高さ。コメントレーンはコメントモードの時だけ表示する */
export function rowTotalHeight(mode: AppMode): number {
  return ROW_HEIGHT + (mode === 'comment' ? COMMENT_LANE_HEIGHT : 0)
}

/** ふきだし同士が重ならないよう、近接コメントをまとめる最小間隔（px） */
const CLUSTER_MIN_GAP_PX = 26

interface Props {
  rowIndex: number
  secondsPerRow: number
  duration: number
  currentTime: number
  sections: Section[]
  mode: AppMode
  activeDragId: string | null
  activeSectionId: string | null
  comments: RecComment[]
  /** トラック部分の幅（px）。近接コメントのまとめ判定に使う */
  trackWidth: number
  selectedCommentIds: string[]
  onFlagPointerDown: (e: React.PointerEvent, sectionId: string, isStart: boolean) => void
  onLabelClick?: (sectionId: string) => void
  onCommentClick?: (comments: RecComment[]) => void
}

export function SeekBarRow({
  rowIndex,
  secondsPerRow,
  duration,
  currentTime,
  sections,
  mode,
  activeDragId,
  activeSectionId,
  comments,
  trackWidth,
  selectedCommentIds,
  onFlagPointerDown,
  onLabelClick,
  onCommentClick,
}: Props) {
  const rowStart = rowIndex * secondsPerRow
  const rowEnd = Math.min((rowIndex + 1) * secondsPerRow, duration)

  const xPct = (t: number) => {
    const clamped = Math.max(rowStart, Math.min(rowEnd, t))
    return ((clamped - rowStart) / secondsPerRow) * 100
  }

  const inRow = (t: number) => t >= rowStart && t <= rowEnd

  const showPlayhead = currentTime >= rowStart && currentTime < rowEnd
  const playheadPct = xPct(currentTime)

  // この段のコメントを、重ならないよう近接分をまとめる
  const rowComments = comments
    .filter((c) => c.time >= rowStart && c.time < rowEnd)
    .sort((a, b) => a.time - b.time)
  const clusters: RecComment[][] = []
  for (const c of rowComments) {
    const prev = clusters[clusters.length - 1]
    const prevX = prev ? (xPct(prev[0].time) / 100) * trackWidth : -Infinity
    const x = (xPct(c.time) / 100) * trackWidth
    if (prev && trackWidth > 0 && x - prevX < CLUSTER_MIN_GAP_PX) {
      prev.push(c)
    } else {
      clusters.push([c])
    }
  }

  const showLane = mode === 'comment'
  return (
    <div className="seekbar-row" style={{ height: rowTotalHeight(mode) }}>
      <div className="row-label" style={{ width: LABEL_WIDTH }}>
        {formatTime(rowStart)}
      </div>

      <div className="row-main">
        {/* コメント専用レーン（コメントモードのみ。ここでのタップはシークにならない） */}
        {showLane && (
        <div className="comment-lane" style={{ height: COMMENT_LANE_HEIGHT }}>
          {clusters.map((cluster) => {
            const first = cluster[0]
            const isSelected = cluster.some((c) => selectedCommentIds.includes(c.id))
            return (
              <button
                key={first.id}
                className={`comment-bubble${isSelected ? ' selected' : ''}`}
                style={{ left: `${xPct(first.time)}%`, ...commentMarkerStyle(first, isSelected) }}
                data-flag="comment"
                title={cluster.length > 1 ? `コメント ${cluster.length}件` : first.text}
                aria-label={cluster.length > 1 ? `コメント ${cluster.length}件` : `コメント: ${first.text}`}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); onCommentClick?.(cluster) }}
              >
                💬{cluster.length > 1 ? cluster.length : ''}
              </button>
            )
          })}
        </div>
        )}

        <div className="row-track">
          {/* 再生・編集モードでは区間ラベルと同程度の厚みの帯を波形上端に置き、押せるようにする。
              区間ラベル（z-index上位）と重なる位置ではラベルが優先される */}
          {!showLane && clusters.map((cluster) => {
            const first = cluster[0]
            const isSelected = cluster.some((c) => selectedCommentIds.includes(c.id))
            return (
              <button
                key={first.id}
                className={`comment-marker${isSelected ? ' selected' : ''}`}
                style={{ left: `${xPct(first.time)}%`, ...commentMarkerStyle(first, isSelected) }}
                data-flag="comment"
                title={cluster.length > 1 ? `コメント ${cluster.length}件` : first.text}
                aria-label={cluster.length > 1 ? `コメント ${cluster.length}件` : `コメント: ${first.text}`}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); onCommentClick?.(cluster) }}
              >
                <span
                  className="comment-marker-dot"
                  style={isSelected ? undefined : { background: commentForeground(commentColor(first), commentOpacity(first)) }}
                  aria-hidden="true"
                />
                {cluster.length > 1 ? cluster.length : ''}
              </button>
            )
          })}
          {/* Section overlays + labels */}
          {sections.map((section) => {
            if (section.startTime >= rowEnd || section.endTime <= rowStart) return null
            const left = xPct(section.startTime)
            const right = 100 - xPct(section.endTime)
            const isExcluded = section.isExcluded
            const isPlayMode = mode === 'play' || mode === 'comment'

            // Label is shown only on the first row of this section
            const isFirstRow = section.startTime >= rowStart && section.startTime < rowEnd
            const labelLeft = Math.max(left, 0)

            // Excluded zone in play mode: same diagonal stripe as edit mode, 90% height, no label
            if (isPlayMode && isExcluded) {
              return (
                <div key={section.id}>
                  <div
                    className="section-overlay excluded"
                    style={{
                      left: `${left}%`,
                      right: `${right}%`,
                      top: '5%',
                      bottom: '5%',
                      background: 'rgba(80,80,80,0.4)',
                      borderTop: '2px solid #555',
                      borderBottom: '2px solid #555',
                    }}
                  />
                </div>
              )
            }

            const isActive = section.id === activeSectionId && mode === 'edit'
            return (
              <div key={section.id}>
                <div
                  className={`section-overlay ${isExcluded ? 'excluded' : ''}${isActive ? ' active' : ''}`}
                  style={{
                    left: `${left}%`,
                    right: `${right}%`,
                    background: isExcluded ? 'rgba(80,80,80,0.4)' : section.color + '40',
                    borderTop: `2px solid ${isExcluded ? '#555' : section.color}`,
                  }}
                />
                {isFirstRow && (
                  isPlayMode ? (
                    // Play mode: compact button at section start, width = content only
                    <button
                      className="section-seekbar-label section-seekbar-label-btn"
                      style={{ left: `calc(${labelLeft}% + 3px)`, color: section.color }}
                      data-flag="label"
                      onClick={() => onLabelClick?.(section.id)}
                    >
                      {section.label}
                    </button>
                  ) : (
                    <span
                      className="section-seekbar-label"
                      // 編集モードは開始旗（三角形、右へ約8px）が一文字目に被るため、旗の右から始める
                      style={{ left: `calc(${labelLeft}% + 12px)`, maxWidth: '45%', color: section.color }}
                    >
                      {section.isExcluded ? '🚫 ' : ''}{section.label}
                    </span>
                  )
                )}
              </div>
            )
          })}

          {/* Flags (edit mode only) */}
          {mode === 'edit' &&
            sections.map((section) => {
              const isDragging = activeDragId === section.id
              return (
                <div key={section.id}>
                  {inRow(section.startTime) && (
                    <div
                      className={`flag flag-start ${isDragging ? 'dragging' : ''}`}
                      style={{ left: `${xPct(section.startTime)}%`, borderTopColor: section.color }}
                      data-flag="start"
                      onPointerDown={(e) => onFlagPointerDown(e, section.id, true)}
                    />
                  )}
                  {inRow(section.endTime) && (
                    <div
                      className={`flag flag-end ${isDragging ? 'dragging' : ''}`}
                      style={{ left: `${xPct(section.endTime)}%`, borderBottomColor: section.color }}
                      data-flag="end"
                      onPointerDown={(e) => onFlagPointerDown(e, section.id, false)}
                    />
                  )}
                </div>
              )
            })}
        </div>

        {/* Playhead（レーンから波形まで通す） */}
        {showPlayhead && (
          <div className="playhead" style={{ left: `${playheadPct}%` }} />
        )}
      </div>
    </div>
  )
}
