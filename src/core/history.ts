/** A bounded undo stack of snapshots, with redo (the canvas keeps one per View). */
export class UndoStack<T> {
  private items: T[] = [];
  private redos: T[] = [];

  constructor(private readonly limit = 50) {}

  /** A new change: keep what was there before it. Redo is cleared. */
  push(before: T): void {
    this.items.push(before);
    if (this.items.length > this.limit) this.items.shift();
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
    if (next !== undefined) {
      this.items.push(current);
      if (this.items.length > this.limit) this.items.shift();
    }
    return next;
  }

  get size(): number {
    return this.items.length;
  }

  get redoSize(): number {
    return this.redos.length;
  }
}
