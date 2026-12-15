/**
 * High precision math helpers to avoid floating point number tail issues in JavaScript.
 */

export const preciseMul = (a: number | string, b: number | string): number => {
  return Math.round(Number(a || 0) * Number(b || 0) * 100) / 100
}

export const preciseAdd = (a: number | string, b: number | string): number => {
  return Math.round((Number(a || 0) + Number(b || 0)) * 100) / 100
}

/**
 * 万元金额保留 6 位小数（精确到角、分：0.01 元 = 0.000001 万元）。
 */
export const roundWan6 = (wan: number | string): number => {
  const num = Number(wan || 0)
  if (!Number.isFinite(num)) return 0
  return Number((Math.round(num * 1000000) / 1000000).toFixed(6))
}

/**
 * 元 → 万元，结果保留 6 位小数以保留角分。
 */
export const yuanToWan = (yuan: number | string): number => {
  const num = Number(yuan || 0)
  if (!Number.isFinite(num)) return 0
  return Number((Math.round(num * 100) / 1000000).toFixed(6))
}
