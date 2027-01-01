import { ModoAlerta } from '@prisma/client';

export type AlertMode = 'fullscreen' | 'notification';

export function defaultAlertMode(userId: number, ownerId: number | null): AlertMode {
  return ownerId != null && userId === ownerId ? 'fullscreen' : 'notification';
}

export function toAlertMode(value: ModoAlerta | AlertMode | string): AlertMode {
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'fullscreen') {
    return 'fullscreen';
  }
  return 'notification';
}

export function toModoAlerta(mode: AlertMode): ModoAlerta {
  return mode === 'fullscreen' ? ModoAlerta.FULLSCREEN : ModoAlerta.NOTIFICATION;
}
