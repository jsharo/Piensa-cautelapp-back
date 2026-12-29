import { TipoAlerta } from '@prisma/client';

export function alertMessage(tipo: TipoAlerta, adultName: string): string {
  return tipo === TipoAlerta.AYUDA
    ? `${adultName} necesita ayuda.`
    : `${adultName} se ha caído.`;
}

export function displayAlertMessage(tipo: TipoAlerta, adultName: string, stored?: string | null): string {
  const expected = alertMessage(tipo, adultName);
  if (!stored) {
    return expected;
  }
  const normalized = stored.toLowerCase();
  if (tipo === TipoAlerta.AYUDA && (normalized.includes('caído') || normalized.includes('caido'))) {
    return expected;
  }
  if (tipo === TipoAlerta.EMERGENCIA && normalized.includes('necesita ayuda')) {
    return expected;
  }
  return stored;
}
