import { createRoot } from 'react-dom/client'
import '@fontsource/vazirmatn/400.css'
import '@fontsource/vazirmatn/500.css'
import '@fontsource/vazirmatn/600.css'
import '@fontsource/vazirmatn/700.css'
import '@fontsource/vazirmatn/800.css'
import App from './App'
import { watchDocumentDigits } from './utils/digits'
import './index.css'

const container = document.getElementById('root')
if (!container) throw new Error('#root element not found')

watchDocumentDigits()
createRoot(container).render(<App />)
