import type { ChoiceKey } from '../engine/types';

export interface InputCallbacks {
  onMathKey?: (playerIndex: 0 | 1, key: ChoiceKey) => void;
  onMathCancel?: () => void;
  onPause?: () => void;
}

/**
 * Keyboard shortcut bridge for Math-Gated Autonomous Combat.
 * Players NEVER manually control fighter movement or attack execution —
 * they strictly decide & solve Math Prompts via touch tap or keyboard shortcuts:
 * - P1 Math Choices: 1 / 2 / 3 / 4 (or A / B / C / D)
 * - P2 Math Choices (2P Duel): 7 / 8 / 9 / 0
 * - Decline / Skip Move: Escape
 * - Pause: P
 */
export class TouchControls {
  private callbacks: InputCallbacks;
  private boundKeyDown: (e: KeyboardEvent) => void;

  constructor(callbacks: InputCallbacks = {}) {
    this.callbacks = callbacks;
    this.boundKeyDown = (e) => this.handleKey(e);
    window.addEventListener('keydown', this.boundKeyDown);
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
  }

  private handleKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    const targetTag = (e.target as HTMLElement | null)?.tagName;
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA') return;

    switch (e.code) {
      // P1 quick math choices
      case 'Digit1':
      case 'KeyA':
        this.callbacks.onMathKey?.(0, 'A');
        break;
      case 'Digit2':
      case 'KeyB':
        this.callbacks.onMathKey?.(0, 'B');
        break;
      case 'Digit3':
      case 'KeyC':
        this.callbacks.onMathKey?.(0, 'C');
        break;
      case 'Digit4':
      case 'KeyD':
        this.callbacks.onMathKey?.(0, 'D');
        break;

      // P2 quick math choices (Local 2P Math Duel)
      case 'Digit7':
        this.callbacks.onMathKey?.(1, 'A');
        break;
      case 'Digit8':
        this.callbacks.onMathKey?.(1, 'B');
        break;
      case 'Digit9':
        this.callbacks.onMathKey?.(1, 'C');
        break;
      case 'Digit0':
        this.callbacks.onMathKey?.(1, 'D');
        break;

      case 'Escape':
        this.callbacks.onMathCancel?.();
        break;
      case 'KeyP':
        this.callbacks.onPause?.();
        break;
    }
  }
}
