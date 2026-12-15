import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { BrowserRouter } from 'react-router-dom'

import { AppRouter } from '@/app/router'
import { store } from '@/app/store'
import { listenForInstall, registerServiceWorker } from '@/pwa/installPrompt'
import { wakeServer } from '@/pwa/wakeServer'

import './index.css'

listenForInstall()
if (import.meta.env.PROD) wakeServer()
registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <AppRouter />
      </BrowserRouter>
    </Provider>
  </StrictMode>,
)
