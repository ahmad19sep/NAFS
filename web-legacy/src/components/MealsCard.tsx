'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, X, Search, Utensils } from 'lucide-react'
import { cn } from '@/lib/utils'
import Sheet from '@/components/ui/Sheet'
import {
  type Meal, type FoodOption,
  CORE_MEALS, EXTRA_MEAL_PRESETS, FOOD_CATEGORIES,
  makeId, isCoreMeal, mealsEaten, searchFood,
} from '@/lib/food'

function MealsCard({ meals, onChange }: {
  meals: Meal[]
  onChange: (next: Meal[]) => void
}) {
  // Which meal's food picker is open
  const [pickerFor, setPickerFor] = useState<string | null>(null)
  const [showAddMeal, setShowAddMeal] = useState(false)

  const eaten = mealsEaten(meals)

  function addItem(mealId: string, food: { name: string; emoji: string }) {
    onChange(meals.map((m) => m.id === mealId
      ? { ...m, items: [...m.items, { id: makeId('f'), name: food.name, emoji: food.emoji }] }
      : m))
  }
  function removeItem(mealId: string, itemId: string) {
    onChange(meals.map((m) => m.id === mealId
      ? { ...m, items: m.items.filter((i) => i.id !== itemId) }
      : m))
  }
  function addMeal(preset: { key: string; label: string; emoji: string }) {
    // Same meal twice in a day is fine (two snacks), so the key is reused but
    // the id is not.
    onChange([...meals, { id: makeId(preset.key), key: preset.key, label: preset.label, emoji: preset.emoji, items: [] }])
    setShowAddMeal(false)
  }
  function removeMeal(mealId: string) {
    onChange(meals.filter((m) => m.id !== mealId))
  }

  const closePicker = useCallback(() => setPickerFor(null), [])

  return (
    <section className="nafs-card p-4 sm:p-5" aria-labelledby="meals-title">
      {/* Header */}
      <div className="mb-4 flex items-center gap-3">
        <span className={cn('icon-tile border-orange-400/20 bg-orange-500/10',
          eaten > 0 ? 'text-orange-400' : 'text-muted-foreground')} aria-hidden>
          <Utensils size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="meals-title" className="section-title">Meals</h2>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">what you ate today</p>
        </div>
        <p className="flex-shrink-0 text-right tabular-nums">
          <span className={cn('text-2xl font-semibold', eaten > 0 ? 'text-orange-400' : 'text-foreground')}>
            {eaten}
          </span>
          <span className="text-sm text-muted-foreground"> {eaten === 1 ? 'time' : 'times'}</span>
        </p>
      </div>

      <div className="space-y-2.5">
        {meals.map((meal) => (
          <div key={meal.id} className={cn('rounded-xl border p-3 transition-colors',
            meal.items.length > 0
              ? 'border-orange-400/25 bg-orange-500/[0.07]'
              : 'border-white/[0.06] bg-white/[0.04]'
          )}>
            <div className="mb-2 flex min-h-[28px] items-center gap-2">
              <span className="text-base" aria-hidden>{meal.emoji}</span>
              <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-foreground">{meal.label}</p>
              {meal.items.length > 0 && (
                <span className="badge flex-shrink-0 bg-orange-500/15 text-orange-300">
                  {meal.items.length} item{meal.items.length === 1 ? '' : 's'}
                </span>
              )}
              {/* Breakfast, lunch and dinner are permanent */}
              {!isCoreMeal(meal.key) && (
                <button type="button" onClick={() => removeMeal(meal.id)} aria-label={`Remove ${meal.label}`}
                  className="icon-btn -my-2 -mr-2 active:text-red-300">
                  <X size={16} aria-hidden />
                </button>
              )}
            </div>

            {meal.items.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-1.5">
                {meal.items.map((item) => (
                  <li key={item.id}
                    className="inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.07] pl-3 text-[13px] text-foreground">
                    <span aria-hidden>{item.emoji}</span>
                    <span className="min-w-0 truncate">{item.name}</span>
                    <button type="button" onClick={() => removeItem(meal.id, item.id)} aria-label={`Remove ${item.name}`}
                      className="pressable relative flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground after:absolute after:-inset-1 after:content-[''] active:bg-red-500/15 active:text-red-300">
                      <X size={14} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <button type="button" onClick={() => setPickerFor(meal.id)}
              className="btn btn-ghost btn-block border border-dashed border-white/15 text-[13px]">
              <Plus size={15} aria-hidden />
              {meal.items.length === 0 ? 'Add food' : 'Add more'}
            </button>
          </div>
        ))}
      </div>

      {/* Extra meals */}
      {showAddMeal ? (
        <div className="surface-inset anim-fade mt-2.5 p-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="section-header">Add another meal</p>
            <button type="button" onClick={() => setShowAddMeal(false)} aria-label="Close"
              className="icon-btn -my-1 -mr-2">
              <X size={16} aria-hidden />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {EXTRA_MEAL_PRESETS.map((p) => (
              <button key={p.key} type="button" onClick={() => addMeal(p)}
                className="chip min-h-[44px] text-foreground">
                <span aria-hidden>{p.emoji}</span>{p.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setShowAddMeal(true)}
          className="btn btn-ghost btn-block mt-2.5 border border-dashed border-white/15">
          <Plus size={16} aria-hidden /> Add another meal
        </button>
      )}

      {pickerFor && (
        <FoodPicker
          mealLabel={meals.find((m) => m.id === pickerFor)?.label ?? 'meal'}
          onPick={(food) => addItem(pickerFor, food)}
          onClose={closePicker}
        />
      )}
    </section>
  )
}

// The health page re-renders on every keystroke in its other fields; meals only
// need to follow their own data.
export default memo(MealsCard)

// ============================================================
// Food picker — search the menu, or add anything not in it
// ============================================================
function FoodPicker({ mealLabel, onPick, onClose }: {
  mealLabel: string
  onPick: (food: { name: string; emoji: string }) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])

  const results = useMemo(() => searchFood(query, category), [query, category])
  const typed = query.trim()
  // Offer "add as other" whenever what they typed isn't already an exact match
  const showAddOther = typed.length > 0 &&
    !results.some((f) => f.name.toLowerCase() === typed.toLowerCase())

  function pick(food: { name: string; emoji: string }) {
    onPick(food)
    setJustAdded(food.name)
    setQuery('')
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setJustAdded(null), 1200)
  }

  return (
    <Sheet open onClose={onClose} title={`Add to ${mealLabel}`}
      className="h-[85dvh] sm:h-[640px] sm:max-w-lg"
      footer={<button type="button" onClick={onClose} className="btn btn-gold btn-block">Done</button>}>
      {/* Search + categories stay pinned while results scroll */}
      <div className="sticky top-0 z-10 -mx-5 bg-popover px-5 pb-3">
        <p className={cn('mb-2.5 text-[13px]', justAdded ? 'font-medium text-emerald-300' : 'text-muted-foreground')}
          role="status" aria-live="polite">
          {justAdded ? `Added ${justAdded}` : 'Tap to add — keep tapping for more'}
        </p>
        <div className="relative">
          <Search size={16} aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={query} onChange={(e) => setQuery(e.target.value)}
            type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off"
            placeholder="Search naan, biryani, chai…" aria-label="Search food" autoFocus
            className="log-input pl-10 pr-3" />
        </div>
        <div className="scroll-x -mx-5 mt-3 px-5" role="group" aria-label="Food categories">
          <button type="button" onClick={() => setCategory(null)} aria-pressed={category === null}
            className="chip">
            All
          </button>
          {FOOD_CATEGORIES.map((c) => (
            <button key={c.id} type="button" aria-pressed={category === c.id}
              onClick={() => setCategory(category === c.id ? null : c.id)}
              className="chip">
              <span aria-hidden>{c.emoji}</span>{c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Results */}
      {showAddOther && (
        <button type="button" onClick={() => pick({ name: typed, emoji: '🍽️' })}
          className="pressable mb-3 flex min-h-[56px] w-full items-center gap-3 rounded-xl border border-gold/40 bg-gold/10 p-3 text-left active:bg-gold/20">
          <span className="text-lg" aria-hidden>🍽️</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-gold">Add &ldquo;{typed}&rdquo;</span>
            <span className="block text-xs text-muted-foreground">not in the menu — add it as your own</span>
          </span>
          <Plus size={16} className="flex-shrink-0 text-gold" aria-hidden />
        </button>
      )}

      {results.length === 0 && !showAddOther && (
        <p className="py-10 text-center text-sm text-muted-foreground">Nothing here — try another search.</p>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {results.map((f: FoodOption) => (
          <button key={`${f.cat}-${f.name}`} type="button" onClick={() => pick(f)}
            className="pressable flex min-h-[48px] items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-2.5 py-2 text-left active:border-orange-400/40 active:bg-orange-500/10">
            <span className="flex-shrink-0 text-lg" aria-hidden>{f.emoji}</span>
            <span className="min-w-0 break-words text-[13px] font-medium leading-tight text-foreground">{f.name}</span>
          </button>
        ))}
      </div>
    </Sheet>
  )
}

export { CORE_MEALS }
