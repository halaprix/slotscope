import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@slotscope/ui/tokens.css';
import { App } from './app/App';

const root = document.getElementById('root');
if (root === null) {
  throw new Error('SlotScope shell: #root element is missing from index.html');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
