import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { createHash, randomUUID } from 'node:crypto'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'
import Category from '#models/category'
import Person from '#models/person'
import Video from '#models/video'
import type User from '#models/user'
import env from '#start/env'
import { VIDEO_TERRITORY_IDS } from '../../shared/video_territories.js'
import { canManageVideo, canViewVideo, coverVersion, mediaVersion } from '#services/video_access'
import { videoLineage } from '#services/video_lineage'
import { videoAssetUrl } from '#utils/url_helper'

const detailsValidator = vine.compile(
  vine.object({
    title: vine.string().trim().maxLength(255).nullable(),
    region: vine.enum(VIDEO_TERRITORY_IDS).nullable().optional(),
    personIds: vine.array(vine.string().uuid()).maxLength(20),
    newPeople: vine.array(vine.string().trim().minLength(2).maxLength(100)).maxLength(20),
    categoryIds: vine.array(vine.string().uuid()).maxLength(20),
    newCategories: vine
      .array(vine.string().trim().minLength(2).maxLength(60))
      .maxLength(20)
      .optional(),
    // Older tabs still submit a single category.
    newCategory: vine.string().trim().minLength(2).maxLength(60).optional(),
  })
)

function permissions(video: Video, user: User) {
  const canCreateCategory = user.isAdmin === true || env.get('VIDEO_METADATA_EDITOR_ID') === user.id
  const canDelete = canManageVideo(video, user)
  return { canEdit: canDelete || canCreateCategory, canCreateCategory, canDelete }
}

async function details(video: Video, user: User) {
  const userId = user.id
  const access = permissions(video, user)
  await video.load('persons', (query) => query.orderBy('name'))
  await video.load('categories', (query) => query.orderBy('name'))

  const categoryOptions = access.canEdit
    ? await Category.query({ client: video.$trx })
        .select('id', 'name')
        .where('is_active', true)
        .orderBy('name')
    : []

  const versions = await videoLineage(video, userId)
  const current = versions.find(({ id }) => id === video.id)
  if (!current) return null
  const parent = versions.find(({ id }) => id === current.parentId)

  const categoryIds = video.categories.map((category) => category.id)
  const related =
    categoryIds.length || video.region
      ? await Video.query({ client: video.$trx })
          .select('id', 'title')
          .where('is_published', true)
          .whereNotIn(
            'id',
            versions.map(({ id }) => id)
          )
          .where((query) => {
            if (categoryIds.length)
              query.whereIn('id', (builder) => {
                builder
                  .from('video_categories')
                  .select('video_id')
                  .whereIn('category_id', categoryIds)
              })
            if (video.region) query.orWhere('region', video.region)
          })
          .orderBy('created_at', 'desc')
          .orderBy('id')
          .limit(4)
      : []

  return {
    video: {
      id: video.id,
      userId: video.userId,
      title: video.title,
      description: video.description,
      filePath: videoAssetUrl(video, 'media'),
      thumbnailPath: videoAssetUrl(video, 'thumbnail'),
      durationSeconds: video.durationSeconds,
      viewCount: video.viewCount ?? 0,
      likeCount: video.likeCount ?? 0,
      isPublished: video.isPublished,
      skipAutoTranscription: video.skipAutoTranscription,
      region: video.region,
      createdAt: video.createdAt.toISO(),
    },
    saved: !!(await (video.$trx ?? db)
      .from('saved_videos')
      .where({ user_id: userId, video_id: video.id })
      .first()),
    related: related.map(({ id, title }) => ({ id, title })),
    source: parent ? { id: parent.id, title: parent.title } : null,
    versions,
    id: video.id,
    title: video.title,
    region: video.region,
    ...access,
    canEditVideo: access.canDelete,
    mediaVersion: mediaVersion(video),
    coverVersion: coverVersion(video),
    persons: video.persons.map(({ id, name, socialMediaHandle, platform }) => ({
      id,
      name,
      socialMediaHandle,
      platform,
    })),
    categories: video.categories.map(({ id, name }) => ({ id, name })),
    categoryOptions: categoryOptions.map(({ id, name }) => ({ id, name })),
  }
}

export default class VideoDetailsController {
  async show({ params, response, auth }: HttpContext) {
    response.header('Cache-Control', 'private, no-store')
    const user = auth.user!
    const video = await Video.find(params.id)
    if (!video || !canViewVideo(video, user.id)) return response.notFound()
    const result = await details(video, user)
    return result ? response.ok(result) : response.notFound()
  }

  async update({ params, response, auth, request }: HttpContext) {
    response.header('Cache-Control', 'private, no-store')
    const user = auth.user!
    return db.transaction(async (trx) => {
      const video = await Video.query({ client: trx }).where('id', params.id).forUpdate().first()
      if (!video || !canViewVideo(video, user.id)) return response.notFound()

      const access = permissions(video, user)
      if (!access.canEdit) return response.forbidden()
      const data = await request.validateUsing(detailsValidator)
      const names = data.newCategories ?? []
      if (data.newCategory) names.push(data.newCategory)
      if (names.length && !access.canCreateCategory) return response.forbidden()
      if (
        data.title?.includes('\0') ||
        names.some((name) => name.includes('\0')) ||
        data.newPeople.some((name) => name.includes('\0'))
      ) {
        return response.unprocessableEntity({
          message: 'Certaines valeurs contiennent un caractère invalide.',
        })
      }
      const people = new Set(data.personIds)
      const categories = new Set(data.categoryIds)
      const tooMany = () =>
        response.unprocessableEntity({
          message: 'Sélectionne au plus 20 personnes et 20 catégories.',
        })
      if (people.size + data.newPeople.length > 20) return tooMany()
      const existingPeople = await Person.query({ client: trx }).whereIn('id', [...people])
      await video.load('categories')
      const currentCategories = new Set(video.categories.map((category) => category.id))
      const selectedCategories = await Category.query({ client: trx }).whereIn('id', [
        ...categories,
      ])
      if (
        existingPeople.length !== people.size ||
        selectedCategories.length !== categories.size ||
        selectedCategories.some(
          (category) => !category.isActive && !currentCategories.has(category.id)
        )
      ) {
        return response.unprocessableEntity({
          message: 'Une personne ou une catégorie sélectionnée est indisponible.',
        })
      }

      // Lock in a consistent order, then validate the entire batch before writing.
      const categoriesByName = new Map<string, string>()
      for (const value of names) {
        const name = value.normalize('NFC')
        const key = name.toLowerCase()
        if (!categoriesByName.has(key)) categoriesByName.set(key, name)
      }
      for (const key of [...categoriesByName.keys()].sort()) {
        await trx.rawQuery('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
          'memebank-category:' + key,
        ])
        const existing = await Category.query({ client: trx })
          .whereRaw('lower(name) = ?', [key])
          .orderBy('id')
          .first()
        if (!existing) continue
        if (!existing.isActive) {
          return response.unprocessableEntity({ message: 'Cette catégorie est désactivée.' })
        }
        categories.add(existing.id)
        categoriesByName.delete(key)
      }
      if (categories.size + categoriesByName.size > 20) return tooMany()
      for (const [key, name] of categoriesByName) {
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

      // Use a stable order before taking advisory locks when a request creates several names.
      const peopleByName = new Map(
        data.newPeople.map((entry) => {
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
          .whereRaw('lower(name) = ?', [key])
          .orderBy('id')
          .first()
        const person = existing ?? (await Person.create({ name }, { client: trx }))
        people.add(person.id)
      }

      await video.related('persons').sync([...people])
      const removed = [...currentCategories].filter((id) => !categories.has(id))
      if (removed.length) await video.related('categories').detach(removed)
      const added = [...categories].filter((id) => !currentCategories.has(id))
      if (added.length) {
        await video
          .related('categories')
          .attach(Object.fromEntries(added.map((id) => [id, { id: randomUUID() }])))
      }

      video.title = data.title ?? ''
      if (data.region !== undefined) video.region = data.region
      // Touch updated_at even when only a relationship changed.
      video.updatedAt = DateTime.now()
      await video.save()
      const result = await details(video, user)
      return result ? response.ok(result) : response.notFound()
    })
  }
}
