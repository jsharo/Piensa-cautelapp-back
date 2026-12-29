export function normalizePhone(value: string): string {
  let cleaned = value.replace(/[^\d+]/g, '').trim();
  if (cleaned.startsWith('00')) {
    cleaned = `+${cleaned.slice(2)}`;
  }

  const digits = cleaned.replace(/\D/g, '');
  if (cleaned.startsWith('+')) {
    return `+${digits}`;
  }
  if (digits.startsWith('593') && digits.length >= 11 && digits.length <= 15) {
    return `+${digits}`;
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return `+593${digits.slice(1)}`;
  }
  if (digits.length === 9 && digits.startsWith('9')) {
    return `+593${digits}`;
  }
  return digits;
}
