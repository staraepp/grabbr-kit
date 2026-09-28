/** Spring presets. Only tabs, presses and job completion are allowed to wobble. */
export const SPRING_TAB = { type: 'spring', visualDuration: 0.35, bounce: 0.22 } as const;
/** The goo indicator's tail: follows the head lazily so the pill stretches between tabs. */
export const SPRING_TAIL = { type: 'spring', visualDuration: 0.55, bounce: 0.08 } as const;
export const SPRING_PRESS = { type: 'spring', stiffness: 600, damping: 28, mass: 0.6 } as const;
export const SPRING_MORPH = { type: 'spring', visualDuration: 0.5, bounce: 0.18 } as const;
export const EASE_OUT = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;

/** Press squish: wider and flatter, like pressing a drop. */
export const PRESS_SQUISH = { scaleX: 1.03, scaleY: 0.94 } as const;
