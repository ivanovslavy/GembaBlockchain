// Pure-bigint helpers for Uniswap V3 math.
// Reimplements TickMath.getSqrtRatioAtTick + LiquidityAmounts.getAmountsForLiquidity
// well enough for display purposes (matches on-chain result within rounding).

const MAX_UINT256 = (1n << 256n) - 1n;
const Q96 = 1n << 96n;

export const MIN_TICK = -887272;
export const MAX_TICK = 887272;

function isqrtBig(n) {
  if (n < 0n) throw new Error("isqrt negative");
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

// Computes sqrt(1.0001^tick) * 2^96 (Q64.96).
// Port of Uniswap V3 TickMath.getSqrtRatioAtTick.
export function getSqrtRatioAtTick(tick) {
  const t = Number(tick);
  if (t < MIN_TICK || t > MAX_TICK) throw new Error("tick out of range");
  const absTick = BigInt(t < 0 ? -t : t);

  let ratio = (absTick & 0x1n) !== 0n
    ? 0xfffcb933bd6fad37aa2d162d1a594001n
    : 0x100000000000000000000000000000000n;

  const mulIf = (bit, m) => {
    if ((absTick & bit) !== 0n) ratio = (ratio * m) >> 128n;
  };
  mulIf(0x2n,    0xfff97272373d413259a46990580e213an);
  mulIf(0x4n,    0xfff2e50f5f656932ef12357cf3c7fdccn);
  mulIf(0x8n,    0xffe5caca7e10e4e61c3624eaa0941cd0n);
  mulIf(0x10n,   0xffcb9843d60f6159c9db58835c926644n);
  mulIf(0x20n,   0xff973b41fa98c081472e6896dfb254c0n);
  mulIf(0x40n,   0xff2ea16466c96a3843ec78b326b52861n);
  mulIf(0x80n,   0xfe5dee046a99a2a811c461f1969c3053n);
  mulIf(0x100n,  0xfcbe86c7900a88aedcffc83b479aa3a4n);
  mulIf(0x200n,  0xf987a7253ac413176f2b074cf7815e54n);
  mulIf(0x400n,  0xf3392b0822b70005940c7a398e4b70f3n);
  mulIf(0x800n,  0xe7159475a2c29b7443b29c7fa6e889d9n);
  mulIf(0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n);
  mulIf(0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n);
  mulIf(0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n);
  mulIf(0x8000n, 0x31be135f97d08fd981231505542fcfa6n);
  mulIf(0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n);
  mulIf(0x20000n, 0x5d6af8dedb81196699c329225ee604n);
  mulIf(0x40000n, 0x2216e584f5fa1ea926041bedfe98n);
  mulIf(0x80000n, 0x48a170391f7dc42444e8fa2n);

  if (t > 0) ratio = MAX_UINT256 / ratio;

  // Right-shift by 32 to convert from Q128.128 to Q64.96; round up.
  return (ratio >> 32n) + ((ratio & ((1n << 32n) - 1n)) === 0n ? 0n : 1n);
}

// Returns { amount0, amount1 } of underlying tokens that liquidity L represents
// given the current sqrt price and the position's [tickLower, tickUpper] bounds.
export function getAmountsForLiquidity(sqrtPriceCurrent, tickLower, tickUpper, liquidity) {
  if (liquidity === 0n) return { amount0: 0n, amount1: 0n };

  const sqrtLower = getSqrtRatioAtTick(tickLower);
  const sqrtUpper = getSqrtRatioAtTick(tickUpper);
  const [sA, sB] = sqrtLower < sqrtUpper ? [sqrtLower, sqrtUpper] : [sqrtUpper, sqrtLower];

  if (sqrtPriceCurrent <= sA) {
    return {
      amount0: (liquidity * Q96 * (sB - sA)) / (sB * sA),
      amount1: 0n,
    };
  }
  if (sqrtPriceCurrent < sB) {
    return {
      amount0: (liquidity * Q96 * (sB - sqrtPriceCurrent)) / (sB * sqrtPriceCurrent),
      amount1: (liquidity * (sqrtPriceCurrent - sA)) / Q96,
    };
  }
  return {
    amount0: 0n,
    amount1: (liquidity * (sB - sA)) / Q96,
  };
}

// Initial sqrtPriceX96 for a brand-new pool, derived from the amounts the user
// wants to deposit. Both amounts are in their token's wei.
export function sqrtPriceX96FromAmounts(amount0Wei, amount1Wei) {
  if (amount0Wei <= 0n || amount1Wei <= 0n) return 0n;
  const ratio = (amount1Wei << 192n) / amount0Wei;
  return isqrtBig(ratio);
}

// Full-range ticks per tick spacing (MIN/MAX_TICK rounded inward to a multiple of the spacing).
export const FEE_SPACING = { 100: 1, 500: 10, 3000: 60, 10000: 200 };
export const fullRange = (fee) => { const s = FEE_SPACING[fee]; return [Math.ceil(MIN_TICK / s) * s, Math.floor(MAX_TICK / s) * s]; };
