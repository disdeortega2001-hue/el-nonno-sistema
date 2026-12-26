/**
 * Códigos de producto automáticos en secuencia: PRD-0001, PRD-0002, PRD-0003…
 *
 * El siguiente número sale del mayor código de la forma PRD-#### que ya exista,
 * así que los huecos que dejen productos eliminados no se reutilizan.
 * Los códigos que no siguen ese formato (p. ej. códigos de barras) se ignoran
 * para la secuencia, pero sí se respetan para no repetir ninguno.
 */
export const PRODUCT_CODE_PREFIX = "PRD";

function formatProductCode(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(4, "0")}`;
}

/**
 * Devuelve una función que entrega un código nuevo cada vez que se llama.
 * Útil para importar varias filas sin que dos reciban el mismo código.
 */
export function productCodeSequence(
  existingCodes: Iterable<string>,
  prefix: string = PRODUCT_CODE_PREFIX,
): () => string {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`, "i");
  const taken = new Set<string>();
  let last = 0;

  for (const raw of existingCodes) {
    const code = String(raw ?? "")
      .trim()
      .toUpperCase();
    if (!code) continue;
    taken.add(code);
    const match = pattern.exec(code);
    if (match) last = Math.max(last, Number(match[1]));
  }

  return () => {
    let candidate: string;
    do {
      last += 1;
      candidate = formatProductCode(prefix, last);
    } while (taken.has(candidate));
    taken.add(candidate);
    return candidate;
  };
}

/** Siguiente código libre para un producto nuevo. */
export function nextProductCode(existingCodes: Iterable<string>): string {
  return productCodeSequence(existingCodes)();
}
