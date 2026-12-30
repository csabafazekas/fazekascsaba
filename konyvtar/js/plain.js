/** Text as it is compared: lower case, without accents, so "gardonyi" finds "Gárdonyi". */
export const plain = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
