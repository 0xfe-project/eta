const FRAME_MS = 1000 / 60;
const PART_PER_FRAME = 3;

interface Run {
  left: number;
  due: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export class Glide {
  private run: Run | undefined;
  private readonly move: (rows: number) => boolean;

  constructor(move: (rows: number) => boolean) {
    this.move = move;
  }

  add(rows: number): void {
    const { run } = this;
    if (run !== undefined) {
      run.left =
        Math.sign(rows) === Math.sign(run.left) ? run.left + rows : rows;
      return;
    }
    const started = { left: rows, due: performance.now(), timer: undefined };
    this.run = started;
    queueMicrotask(() => this.step(started));
  }

  stop(): void {
    clearTimeout(this.run?.timer);
    this.run = undefined;
  }

  private step(run: Run): void {
    if (run !== this.run) return;
    if (run.left === 0) {
      this.run = undefined;
      return;
    }
    const part = Math.ceil(Math.abs(run.left) / PART_PER_FRAME);
    const rows = Math.sign(run.left) * part;
    run.left -= rows;
    if (!this.move(rows)) run.left = 0;
    const now = performance.now();
    const next = run.due + FRAME_MS;
    run.due = next < now ? now + FRAME_MS : next;
    run.timer = setTimeout(() => this.step(run), run.due - now);
  }
}
