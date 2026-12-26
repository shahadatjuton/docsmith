import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { isDesktop, isNative } from './lib/platform';
import '@fontsource/dancing-script/600.css';
import '@fontsource/great-vibes/400.css';
import '@fontsource/caveat/600.css';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);

// Website only: installable app + offline in-browser tools. The desktop and mobile apps ship their files already.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !isDesktop() && !isNative()) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
