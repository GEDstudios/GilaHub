import '@fontsource-variable/figtree';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/frank-ruhl-libre';
import '@fontsource-variable/heebo';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';
import './styles/desktop.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { watchKeyboard } from './app/ui/keyboardRoom';
import { watchForUpdates } from './app/update';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

watchKeyboard();

// This page's own code, as the build named it (e.g. /assets/index-3fa1.js): the update watch asks about it.
if (import.meta.env.PROD) watchForUpdates(new URL(import.meta.url).pathname);
