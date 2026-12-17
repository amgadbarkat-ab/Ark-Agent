/**
 * The hexadecimal digits of pi after the point, `count` of them (Machin's formula in BigInt). Blowfish
 * starts from them (P-array, then the four S-boxes), so blowfish.gen.ts is checked against this.
 */
export function piHexDigits(count: number): string {
  const bits = BigInt(count * 4 + 64);
  const one = 1n << bits;
  const atanInv = (x: bigint) => {
    let sum = 0n;
    let term = one / x;
    const x2 = x * x;
    for (let k = 1n; term !== 0n; k += 2n) {
      sum += (k % 4n === 1n ? 1n : -1n) * (term / k);
      term /= x2;
    }
    return sum;
  };
  const pi = 16n * atanInv(5n) - 4n * atanInv(239n);
  const fraction = (pi - 3n * one) >> 64n;
  return fraction.toString(16).padStart(count, "0");
}
