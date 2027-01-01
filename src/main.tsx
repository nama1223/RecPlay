import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// 新しいService Workerが有効化されたらページをリロードして最新版を適用する
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    window.location.reload()
  })
}

// キャッシュ自動削除の対象から外すよう要求（同一オリジン全アプリ分が守られる）
try {
  if (navigator.storage?.persist) {
    const askPersist = () => {
      navigator.storage.persisted()
        .then(p => { if (!p) return navigator.storage.persist() })
        .catch(() => {})
    }
    askPersist()
    window.addEventListener('pointerdown', askPersist, { once: true })
  }
} catch { /* 非対応環境では何もしない */ }
