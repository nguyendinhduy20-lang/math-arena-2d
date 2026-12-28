import type { ChoiceKey } from '../engine/types';

export interface InputCallbacks {
  onMathKey?: (key: ChoiceKey) => void;
  onMathCancel?: () => void;
  onPause?: () => void;
  onEscape?: () => void;
}

/**
 * Keyboard shortcut bridge for Math-Gated Autonomous Combat (Offline AI & Online PvP).
 * Players strictly decide & solve Math Prompts via touch tap or main keyboard shortcuts:
 * - Math Choices: 1 / 2 / 3 / 4 (or A / B / C / D)
 * - Escape: Close/Toggle Pause or Decline active Math Prompt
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
      case 'Digit1':
      case 'KeyA':
        this.callbacks.onMathKey?.('A');
        break;
      case 'Digit2':
      case 'KeyB':
        this.callbacks.onMathKey?.('B');
        break;
      case 'Digit3':
      case 'KeyC':
        this.callbacks.onMathKey?.('C');
        break;
      case 'Digit4':
      case 'KeyD':
        this.callbacks.onMathKey?.('D');
        break;
      case 'Escape':
        if (this.callbacks.onEscape) {
          this.callbacks.onEscape();
        } else {
          this.callbacks.onMathCancel?.();
        }
        break;
      case 'KeyP':
        this.callbacks.onPause?.();
        break;
    }
  }
}
