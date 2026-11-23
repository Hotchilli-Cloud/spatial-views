/** A bounded undo stack of steps, with redo (the canvas keeps one). */
export class UndoStack<T> {
  private items: T[] = [];
  private redos: T[] = [];

  constructor(private readonly limit = 50) {}

  private keep(x: T): void {
    this.items.push(x);
    if (this.items.length > this.limit) this.items.shift();
  }

  /** A new change: keep what was there before it (or the step itself). Redo is cleared. */
  push(before: T): void {
    this.keep(before);
    this.redos = [];
  }

  /** Step back: the snapshot to restore. `current` (if given) can be redone. */
  pop(current?: T): T | undefined {
    const before = this.items.pop();
    if (before !== undefined && current !== undefined) this.redos.push(current);
    return before;
  }

  /** Step forward again after an undo: the snapshot to restore. `current` goes back on the undo stack. */
  redo(current: T): T | undefined {
    const next = this.redos.pop();
    if (next !== undefined) this.keep(current);
    return next;
  }

  /** For steps that are their own inverse (a pin): put one on the redo stack, or take one off it. */
  pushRedo(step: T): void {
    this.redos.push(step);
  }

  popRedo(): T | undefined {
    return this.redos.pop();
  }

  /** Back on the undo stack after a redo, without clearing redo. */
  pushBack(step: T): void {
    this.keep(step);
  }

  get size(): number {
    return this.items.length;
  }

  get redoSize(): number {
    return this.redos.length;
  }
}
