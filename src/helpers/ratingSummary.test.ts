import { describe, expect, it } from 'vitest'
import { summarizeRatings } from './ratingSummary.js'

describe('summarizeRatings', () => {
  it('gives no average and zero counts when there are no reviews', () => {
    expect(summarizeRatings([])).toEqual({
      avgRating: null,
      reviewCount: 0,
      ratingCounts: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
    })
  })

  it('counts each star and averages them', () => {
    const summary = summarizeRatings([5, 5, 4, 1])
    expect(summary.reviewCount).toBe(4)
    expect(summary.avgRating).toBe(3.75)
    expect(summary.ratingCounts).toEqual({ '1': 1, '2': 0, '3': 0, '4': 1, '5': 2 })
  })

  it('leaves out ratings outside 1 to 5 everywhere, so the bars add up to the total', () => {
    const summary = summarizeRatings([5, 0, 6, 2.5, 3])
    expect(summary.reviewCount).toBe(2)
    expect(summary.avgRating).toBe(4)
    const barsTotal = Object.values(summary.ratingCounts).reduce((a, b) => a + b, 0)
    expect(barsTotal).toBe(summary.reviewCount)
  })
})
