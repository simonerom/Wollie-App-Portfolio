export const SMALL_USD = 1;
export function isSmall(x) {
    return x.value !== null && x.value.usd < SMALL_USD && x.answered === 0;
}
