import { Prisma } from '@prisma/client'
import prisma from '../config/db.js'
import { AppError } from '../errors/AppError.js'

const LOG_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/
const DEFAULT_WATER_GLASSES_GOAL = 8

export function assertLogDate(logDate: string): void {
  if (!LOG_DATE_REGEX.test(logDate)) {
    throw new AppError('Invalid log date (use YYYY-MM-DD)', 400, 'INVALID_LOG_DATE_400')
  }
}

function macroGoalsFromDailyCal(dailyCal: number): { proteinG: number; carbsG: number; fatG: number } {
  const cal = Math.max(1200, Math.min(8000, dailyCal))
  return {
    proteinG: Math.max(1, Math.round((cal * 0.28) / 4)),
    carbsG: Math.max(1, Math.round((cal * 0.42) / 4)),
    fatG: Math.max(1, Math.round((cal * 0.3) / 9)),
  }
}

function mealTargetsKcal(dailyCal: number) {
  const c = Math.max(1200, Math.min(8000, dailyCal))
  return {
    breakfast: Math.round(c * 0.225),
    lunch: Math.round(c * 0.325),
    dinner: Math.round(c * 0.3),
    snack: Math.round(c * 0.15),
  }
}

function serializeEntry(e: {
  id: string
  logDate: string
  meal: string
  name: string
  servingLabel: string
  kcal: number
  protein: number
  carbs: number
  fat: number
  quantity: number
}) {
  return {
    id: e.id,
    logDate: e.logDate,
    meal: e.meal,
    name: e.name,
    servingLabel: e.servingLabel,
    kcal: e.kcal,
    protein: e.protein,
    carbs: e.carbs,
    fat: e.fat,
    quantity: e.quantity,
  }
}

export async function getNutritionDiaryForDate(userId: string, logDate: string) {
  assertLogDate(logDate)

  const [entries, day, goal] = await Promise.all([
    prisma.nutritionDiaryEntry.findMany({
      where: { userId, logDate },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.nutritionDiaryDay.findUnique({
      where: { userId_logDate: { userId, logDate } },
    }),
    prisma.userGoal.findUnique({
      where: { userId },
      select: { dailyCalorieGoal: true, dailyWaterGlassesGoal: true },
    }),
  ])

  const dailyCalorieGoal =
    goal?.dailyCalorieGoal != null && goal.dailyCalorieGoal > 0 ? goal.dailyCalorieGoal : 2000

  const macros = macroGoalsFromDailyCal(dailyCalorieGoal)
  const mealTargets = mealTargetsKcal(dailyCalorieGoal)

  return {
    date: logDate,
    waterGlasses: day?.waterGlasses ?? 0,
    waterGlassesGoal: goal?.dailyWaterGlassesGoal ?? DEFAULT_WATER_GLASSES_GOAL,
    dailyCalorieGoal,
    proteinGoalG: macros.proteinG,
    carbsGoalG: macros.carbsG,
    fatGoalG: macros.fatG,
    mealTargetsKcal: mealTargets,
    entries: entries.map(serializeEntry),
  }
}

export async function createNutritionDiaryEntry(
  userId: string,
  data: {
    logDate: string
    meal: string
    name: string
    servingLabel?: string
    kcal: number
    protein?: number
    carbs?: number
    fat?: number
    quantity?: number
  },
) {
  assertLogDate(data.logDate)
  const qty = data.quantity ?? 1
  if (qty < 1 || qty > 999) {
    throw new AppError('Quantity must be between 1 and 999', 400, 'INVALID_QUANTITY_400')
  }

  const serving =
    (data.servingLabel ?? '').trim().slice(0, 50) || '1 serving'

  const entry = await prisma.nutritionDiaryEntry.create({
    data: {
      userId,
      logDate: data.logDate,
      meal: data.meal,
      name: data.name.trim().slice(0, 100),
      servingLabel: serving,
      kcal: data.kcal,
      protein: data.protein ?? 0,
      carbs: data.carbs ?? 0,
      fat: data.fat ?? 0,
      quantity: qty,
    },
  })
  return serializeEntry(entry)
}

export async function updateNutritionDiaryEntryQuantity(
  userId: string,
  entryId: string,
  quantity: number,
): Promise<{ deleted: boolean; entry?: ReturnType<typeof serializeEntry> }> {
  if (quantity < 0 || quantity > 999) {
    throw new AppError('Quantity must be between 0 and 999', 400, 'INVALID_QUANTITY_400')
  }

  const existing = await prisma.nutritionDiaryEntry.findFirst({
    where: { id: entryId, userId },
  })
  if (!existing) {
    throw new AppError('Entry not found', 404, 'NUTRITION_ENTRY_NOT_FOUND_404')
  }

  if (quantity === 0) {
    await prisma.nutritionDiaryEntry.delete({ where: { id: entryId } })
    return { deleted: true }
  }

  const entry = await prisma.nutritionDiaryEntry.update({
    where: { id: entryId },
    data: { quantity },
  })
  return { deleted: false, entry: serializeEntry(entry) }
}

export async function deleteNutritionDiaryEntry(userId: string, entryId: string): Promise<void> {
  const res = await prisma.nutritionDiaryEntry.deleteMany({
    where: { id: entryId, userId },
  })
  if (res.count === 0) {
    throw new AppError('Entry not found', 404, 'NUTRITION_ENTRY_NOT_FOUND_404')
  }
}

/** Per-calendar-day summaries for browsing past food logs (newest days first). */
export async function getNutritionDiaryHistorySummaries(userId: string, limit: number) {
  const cap = Math.min(90, Math.max(1, limit))

  type AggRow = { log_date: string; total_kcal: number; entry_count: number }
  const entryAgg = await prisma.$queryRaw<AggRow[]>(
    Prisma.sql`
      SELECT e.log_date,
             (COALESCE(SUM(e.kcal * e.quantity), 0))::int AS total_kcal,
             COUNT(*)::int AS entry_count
      FROM nutrition_diary_entries e
      WHERE e.user_id = ${userId}::uuid
      GROUP BY e.log_date
      ORDER BY e.log_date DESC
      LIMIT ${cap * 3}
    `,
  )

  const waterRows = await prisma.nutritionDiaryDay.findMany({
    where: { userId },
    select: { logDate: true, waterGlasses: true },
    orderBy: { logDate: 'desc' },
    take: cap * 3,
  })

  const byDate = new Map<
    string,
    { date: string; totalKcal: number; entryCount: number; waterGlasses: number }
  >()

  for (const r of entryAgg) {
    byDate.set(r.log_date, {
      date: r.log_date,
      totalKcal: r.total_kcal,
      entryCount: r.entry_count,
      waterGlasses: 0,
    })
  }

  for (const w of waterRows) {
    const cur = byDate.get(w.logDate)
    if (cur) {
      cur.waterGlasses = w.waterGlasses
    } else if (w.waterGlasses > 0) {
      byDate.set(w.logDate, {
        date: w.logDate,
        totalKcal: 0,
        entryCount: 0,
        waterGlasses: w.waterGlasses,
      })
    }
  }

  const sorted = [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1))
  return { days: sorted.slice(0, cap) }
}

export async function patchNutritionDiaryDayWater(
  userId: string,
  logDate: string,
  waterGlasses: number,
): Promise<{ waterGlasses: number }> {
  assertLogDate(logDate)
  if (waterGlasses < 0 || waterGlasses > 24) {
    throw new AppError('Water glasses must be between 0 and 24', 400, 'INVALID_WATER_400')
  }

  const row = await prisma.nutritionDiaryDay.upsert({
    where: { userId_logDate: { userId, logDate } },
    create: { userId, logDate, waterGlasses },
    update: { waterGlasses },
  })
  return { waterGlasses: row.waterGlasses }
}
