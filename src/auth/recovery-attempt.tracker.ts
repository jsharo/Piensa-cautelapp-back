import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS = 8;

@Injectable()
export class RecoveryAttemptTracker {
  private readonly hits = new Map<string, number[]>();

  assertAllowed(key: string): void {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((stamp) => now - stamp < WINDOW_MS);
    if (recent.length >= MAX_REQUESTS) {
      throw new HttpException(
        'Demasiados intentos. Espera unos minutos.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size <= 5000) {
      return;
    }
    for (const [entry, stamps] of this.hits) {
      const active = stamps.filter((stamp) => now - stamp < WINDOW_MS);
      if (active.length === 0) {
        this.hits.delete(entry);
      } else {
        this.hits.set(entry, active);
      }
      if (this.hits.size <= 5000) {
        return;
      }
    }
  }
}
