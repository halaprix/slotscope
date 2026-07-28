import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/spline-sans-mono/400.css';
import '@fontsource/spline-sans-mono/500.css';
import '@fontsource/spline-sans-mono/600.css';
import '@fontsource/archivo/400.css';
import '@fontsource/archivo/500.css';
import '@fontsource/archivo/600.css';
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
