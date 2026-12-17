import { createHash, randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Category from '#models/category'
import Person from '#models/person'
import type User from '#models/user'
import type Video from '#models/video'
import env from '#start/env'

export function canCreateVideoCategory(user: User) {
  return user.isAdmin === true || env.get('VIDEO_METADATA_EDITOR_ID') === user.id
}

export class VideoMetadataError extends Error {
  constructor(
    public code: 'category_disabled' | 'category_creation_not_allowed' | 'too_many_categories'
  ) {
    super(code)
  }
}

// Acquire locks in the same order for imports and concurrent edits. No writes
// until all requested categories have been checked, including the existing IDs.
export async function resolveCategories(
  trx: TransactionClientContract,
  user: User,
  names: string[],
  selected: Set<string> = new Set()
) {
  const missing = new Map<string, string>()
  for (const value of names) {
    const name = value.normalize('NFC')
    const key = name.toLowerCase()
    if (!missing.has(key)) missing.set(key, name)
  }
  for (const key of [...missing.keys()].sort()) {
    await trx.rawQuery('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
      'memebank-category:' + key,
    ])
    const existing = await Category.query({ client: trx })
      .whereRaw('lower(normalize(name, NFC)) = ?', [key])
      .orderBy('id')
      .forShare()
      .first()
    if (!existing) continue
    if (!existing.isActive) throw new VideoMetadataError('category_disabled')
    selected.add(existing.id)
    missing.delete(key)
  }
  if (missing.size && !canCreateVideoCategory(user)) {
    throw new VideoMetadataError('category_creation_not_allowed')
  }
  if (selected.size + missing.size > 20) throw new VideoMetadataError('too_many_categories')
  return { selected, missing }
}

export async function resolveVideoMetadata(
  trx: TransactionClientContract,
  user: User,
  names: { persons: string[]; categories: string[] },
  people = new Set<string>(),
  categories = new Set<string>()
) {
  const { missing } = await resolveCategories(trx, user, names.categories, categories)
  for (const [key, name] of missing) {
    const category = await Category.create(
      {
        name,
        slug: 'categorie-' + createHash('sha256').update(key).digest('hex'),
        isActive: true,
        displayOrder: 0,
      },
      { client: trx }
    )
    categories.add(category.id)
  }

  const peopleByName = new Map(
    names.persons.map((entry) => {
      const name = entry.normalize('NFC')
      return [name.toLowerCase(), name]
    })
  )
  for (const key of [...peopleByName.keys()].sort()) {
    const name = peopleByName.get(key)!
    await trx.rawQuery('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
      'memebank-person:' + key,
    ])
    const existing = await Person.query({ client: trx })
      .whereRaw('lower(normalize(name, NFC)) = ?', [key])
      .orderBy('id')
      .first()
    const person = existing ?? (await Person.create({ name }, { client: trx }))
    people.add(person.id)
  }
  return { people, categories }
}

export async function syncVideoMetadata(
  video: Video,
  { people, categories }: { people: Set<string>; categories: Set<string> },
  currentCategories = new Set<string>()
) {
  await video.related('persons').sync([...people])
  const removed = [...currentCategories].filter((id) => !categories.has(id))
  if (removed.length) await video.related('categories').detach(removed)
  const added = [...categories].filter((id) => !currentCategories.has(id))
  if (added.length) {
    await video
      .related('categories')
      .attach(Object.fromEntries(added.map((id) => [id, { id: randomUUID() }])))
  }
}
