// Mismo rango que las restricciones alerta_pulso_chk y dispositivo_pulso_chk.
const MIN_PULSE = 20;
const MAX_PULSE = 250;

/**
 * Devuelve el pulso si es una lectura válida, o null si no lo es.
 * La pulsera envía 0 antes del primer latido y promedios bajos mientras arranca.
 */
export function validPulse(bpm: number | null | undefined): number | null {
  if (bpm == null || bpm < MIN_PULSE || bpm > MAX_PULSE) {
    return null;
  }
  return Math.round(bpm);
}
