/** A bounded undo stack of snapshots (the canvas keeps one per View). */
export class UndoStack<T> {
  private items: T[] = [];

  constructor(private readonly limit = 50) {}

  push(before: T): void {
    this.items.push(before);
    if (this.items.length > this.limit) this.items.shift();
  }

  pop(): T | undefined {
    return this.items.pop();
  }

  get size(): number {
    return this.items.length;
  }
}
