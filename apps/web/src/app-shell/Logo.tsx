// The Runvey mark: a route through checkpoints. Colours come from tokens.
export function LogoMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <rect width="24" height="24" rx="6" className="fill-primary" />
      <path
        d="M6.5 18V13.5a2.5 2.5 0 0 1 2.5-2.5h6a2.5 2.5 0 0 0 2.5-2.5V6"
        fill="none"
        className="stroke-primary-foreground"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx="6.5"
        cy="18"
        r="1.9"
        className="fill-primary stroke-primary-foreground"
        strokeWidth="1.8"
      />
      <circle cx="17.5" cy="6" r="2.3" className="fill-primary-foreground" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2">
      <LogoMark />
      <span className="text-[15px] font-[650] tracking-[-0.02em] text-text">runvey</span>
    </span>
  );
}
