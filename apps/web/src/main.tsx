import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { ThemeProvider } from './theme/ThemeProvider.tsx';

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <main className="p-8 font-sans">Runvey</main>
    </ThemeProvider>
  </StrictMode>,
);
