import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import { App } from './App';
import { apiUrl } from './chat/apiUrl';

// Wakes the API while the visitor reads, so a first question doesn't wait for a cold start.
if (import.meta.env.MODE !== 'mock') fetch(apiUrl('/api/health')).catch(() => {});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
