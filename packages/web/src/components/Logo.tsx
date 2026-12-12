/** Логотип «Подпись» (финал) — файлы из /workspace/uprava/logo/final-podpis, скопированы в public/logo. */
export function Logo({ variant = 'full', onDark = false, height = 28 }: { variant?: 'full' | 'mark'; onDark?: boolean; height?: number }) {
  const src = variant === 'full'
    ? (onDark ? '/logo/lockup-horizontal-on-dark.svg' : '/logo/lockup-horizontal.svg')
    : height < 48 ? (onDark ? '/logo/mark-small24-on-dark.svg' : '/logo/mark-small24.svg') : (onDark ? '/logo/mark-on-dark.svg' : '/logo/mark.svg');
  return <img className="up-logo" src={src} alt="Управа" height={height} style={{ height }} />;
}
