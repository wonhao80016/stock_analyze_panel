// A square seal with a single candlestick cut out; fills with currentColor so callers set the brand tint.
interface LogoProps {
  className?: string
  size?: number
  style?: React.CSSProperties
}

const LOGO_PATH =
  'M7 2h18a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Z' +
  'm8 5v4h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h3v4h2v-4h3a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-3V7h-2Z'

export function Logo({ className, size = 32, style }: LogoProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={className}
      style={style}
      role="img"
      aria-label="Itoy 的台股監控看板"
    >
      <path d={LOGO_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  )
}
