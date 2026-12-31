function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Crea un filtro por nombre que ignora mayúsculas y acentos.
 * Cada palabra buscada debe aparecer en el nombre; una búsqueda vacía acepta todo.
 */
export function nameMatcher(query = ''): (name: string) => boolean {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  return (name) => {
    const normalized = normalize(name);
    return terms.every((term) => normalized.includes(term));
  };
}
