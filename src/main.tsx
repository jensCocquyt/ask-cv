import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import { App } from './App';
import { apiUrl } from './chat/apiUrl';
import { chatEnabled } from './chat/enabled';

// Wakes the API while the visitor reads.
if (chatEnabled()) fetch(apiUrl('/api/health')).catch(() => {});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
