import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

// Keep #overlay and #region-selector 100% transparent over the OS desktop,
// while preventing white overscroll flashes in standard browser / main studio views.
if (
  typeof window !== 'undefined' &&
  window.location.hash !== '#overlay' &&
  window.location.hash !== '#region-selector'
) {
  document.documentElement.style.backgroundColor = '#0b0c10';
  document.body.style.backgroundColor = '#0b0c10';
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
