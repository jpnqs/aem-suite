/**
 * Events per second over the last seconds (Server Activity app: messages of a live subscription or a run).
 * One counter per second in a ring, so it costs the same however many events come in.
 */
export class RateMeter {
  private readonly buckets: number[]
  /** the second (epoch seconds) of each bucket */
  private readonly seconds: number[]

  constructor(
    private readonly windowSeconds = 10,
    private readonly now: () => number = Date.now
  ) {
    this.buckets = new Array<number>(windowSeconds).fill(0)
    this.seconds = new Array<number>(windowSeconds).fill(-1)
  }

  add(count = 1): void {
    const second = Math.floor(this.now() / 1000)
    const i = second % this.windowSeconds
    if (this.seconds[i] !== second) {
      this.seconds[i] = second
      this.buckets[i] = 0
    }
    this.buckets[i] += count
  }

  /** Average per second over the window, one decimal. The current second counts as a full one. */
  perSecond(): number {
    const second = Math.floor(this.now() / 1000)
    let sum = 0
    for (let i = 0; i < this.windowSeconds; i++) if (second - this.seconds[i] < this.windowSeconds) sum += this.buckets[i]
    return Math.round((sum / this.windowSeconds) * 10) / 10
  }
}
