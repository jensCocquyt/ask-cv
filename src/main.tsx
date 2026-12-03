import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import { App } from './App';

// Wakes the chat's function host while the visitor reads, so a first question doesn't wait for a cold start.
if (import.meta.env.MODE !== 'mock') fetch('/api/health').catch(() => {});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
