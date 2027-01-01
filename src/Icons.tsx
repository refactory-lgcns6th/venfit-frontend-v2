const base = (size: number, width: number) => ({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: width, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true })

export const IconPlus = () => <svg {...base(16, 2)}><path d="M12 5v14M5 12h14" /></svg>
export const IconChevronRight = () => <svg {...base(14, 2.2)}><path d="M9 6l6 6-6 6" /></svg>
export const IconSend = () => <svg {...base(17, 2.4)}><path d="M12 19V6M6 11.5L12 5.5l6 6" /></svg>
export const IconBell = () => <svg {...base(16, 1.8)}><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4" /></svg>
export const IconClose = () => <svg {...base(18, 1.7)}><path d="M6 6l12 12M18 6L6 18" /></svg>
