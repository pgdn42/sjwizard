import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './history.css'
import HistoryApp from './HistoryApp.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HistoryApp />
  </StrictMode>,
)
