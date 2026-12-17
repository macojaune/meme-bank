import limits from './upload-limits.json' with { type: 'json' }

export const regions = limits.territories.map(({ id }) => id)

function names(values, maxLength) {
  if (!Array.isArray(values) || values.length > 20) return null
  const unique = new Map()
  for (const value of values) {
    if (typeof value !== 'string' || value.includes('\0') || !value.isWellFormed()) return null
    const name = value.trim().normalize('NFC')
    const length = [...name].length
    if (length < 2 || length > maxLength) return null
    const key = name.toLowerCase()
    if (!unique.has(key)) unique.set(key, name)
  }
  return [...unique.values()]
}

export function validateMetadata({ region, description, persons = [], categories = [] }) {
  if (region !== undefined && !regions.includes(region)) return { error: 'invalid_region' }
  if (
    description != null &&
    (typeof description !== 'string' ||
      description.includes('\0') ||
      [...description].length > 5000)
  ) {
    return { error: 'invalid_description' }
  }
  const people = names(persons, 100)
  if (!people) return { error: 'invalid_persons' }
  const labels = names(categories, 60)
  if (!labels) return { error: 'invalid_categories' }
  return { region, description: description || undefined, persons: people, categories: labels }
}

// Preserve the original fingerprint when no extra metadata was supplied.
export function canonicalMetadata({ region, description, persons, categories }) {
  return {
    region,
    description,
    persons: persons.length ? persons.map((name) => name.toLowerCase()).sort() : undefined,
    categories: categories.length ? categories.map((name) => name.toLowerCase()).sort() : undefined,
  }
}
