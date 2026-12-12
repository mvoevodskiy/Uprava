/// <reference types="vite/client" />
declare module '*.css';
declare module '@astryxdesign/core/locales/*.json' { const v: Record<string, { defaultMessage: string }>; export default v; }
interface Window { Telegram?: { WebApp?: { initData?: string; ready?: () => void; expand?: () => void; colorScheme?: 'light' | 'dark'; safeAreaInset?: { top: number }; contentSafeAreaInset?: { top: number }; setHeaderColor?: (c: string) => void } } }
