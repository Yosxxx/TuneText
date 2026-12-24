/** Where each row starts, and at the end how high all rows are together. */
export function rowOffsets(count: number, heightOf: (index: number) => number): Float64Array {
  const offsets = new Float64Array(count + 1)
  for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + heightOf(i)
  return offsets
}

/** The rows to build for what can be seen, and `extra` more on each side. `last` is included. */
export function visibleRows(
  offsets: Float64Array,
  scrollTop: number,
  viewHeight: number,
  extra: number,
): { first: number; last: number } {
  const count = offsets.length - 1
  if (count === 0) return { first: 0, last: -1 }
  /** The row at this height. */
  const rowAt = (y: number) => {
    let low = 0
    let high = count - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (offsets[middle] <= y) low = middle
      else high = middle - 1
    }
    return low
  }
  return {
    first: Math.max(0, rowAt(scrollTop) - extra),
    last: Math.min(count - 1, rowAt(scrollTop + viewHeight) + extra),
  }
}
