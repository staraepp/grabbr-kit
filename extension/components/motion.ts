/** Spring presets. Only tabs, presses and job completion are allowed to wobble. */
export const SPRING_TAB = { type: 'spring', visualDuration: 0.35, bounce: 0.22 } as const;
export const SPRING_PRESS = { type: 'spring', stiffness: 600, damping: 28, mass: 0.6 } as const;
export const SPRING_MORPH = { type: 'spring', visualDuration: 0.5, bounce: 0.18 } as const;
export const EASE_OUT = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;
