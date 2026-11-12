/** How many reviews gave each star, keyed by the star (1 to 5). */
export type RatingCounts = Record<'1' | '2' | '3' | '4' | '5', number>

export type RatingSummary = {
  avgRating: number | null
  reviewCount: number
  ratingCounts: RatingCounts
}

/**
 * The average, the total and the count per star, from every rating a coach
 * has. The profile draws its 5-to-1 bars from `ratingCounts`, so a rating
 * outside 1 to 5 is left out of all three rather than skewing the average.
 */
export function summarizeRatings(ratings: readonly number[]): RatingSummary {
  const ratingCounts: RatingCounts = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 }
  let sum = 0
  let reviewCount = 0
  for (const rating of ratings) {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) continue
    ratingCounts[String(rating) as keyof RatingCounts] += 1
    sum += rating
    reviewCount += 1
  }
  return {
    avgRating: reviewCount > 0 ? sum / reviewCount : null,
    reviewCount,
    ratingCounts,
  }
}
