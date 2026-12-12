import '@fontsource/golos-text/cyrillic-400.css'; import '@fontsource/golos-text/cyrillic-500.css'; import '@fontsource/golos-text/cyrillic-600.css';
import '@fontsource/golos-text/latin-400.css'; import '@fontsource/golos-text/latin-500.css'; import '@fontsource/golos-text/latin-600.css';
import '@fontsource/onest/cyrillic-600.css'; import '@fontsource/onest/latin-600.css';
import '@fontsource/jetbrains-mono/cyrillic-400.css'; import '@fontsource/jetbrains-mono/latin-400.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import './theme/kabinet.css';
import './app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from './i18n';
import { Root } from './App';

createRoot(document.getElementById('root')!).render(<StrictMode><I18nProvider><Root /></I18nProvider></StrictMode>);
