import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// The panel's component styles, for the template modal this page borrows -
// first, so the page's own stylesheet wins wherever the two say the same
// thing. The panel's index.css is deliberately NOT here: nothing on this page
// is laid out by it, and depending on it would tie the history to the panel's
// document.
import '../components/modules.css'
import './history.css'
import HistoryApp from './HistoryApp.tsx'
import { extensionBackend } from '../panel/extension/backend.ts'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HistoryApp backend={extensionBackend} />
  </StrictMode>,
)
