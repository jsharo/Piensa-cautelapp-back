import { ModoAlerta } from '@prisma/client';

export type AlertMode = 'fullscreen' | 'notification';

export function defaultAlertMode(userId: number, ownerId: number | null): AlertMode {
  return ownerId != null && userId === ownerId ? 'fullscreen' : 'notification';
}

/** El dueño siempre queda en fullscreen, aunque tenga notification guardado. */
export function effectiveAlertMode(
  userId: number,
  ownerId: number | null,
  stored?: AlertMode | null,
): AlertMode {
  if (ownerId != null && userId === ownerId) {
    return 'fullscreen';
  }
  return stored ?? defaultAlertMode(userId, ownerId);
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
