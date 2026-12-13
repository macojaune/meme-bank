import vine from '@vinejs/vine'
import { formats, MAX_DIMENSION, validCrop, type Crop } from '../../shared/remix_crop.js'
import { MIN_REMIX_DURATION_MS, MAX_REMIX_DURATION_MS } from '../../shared/remix_timeline.js'

const pixel = (minimum: number) =>
  vine.number({ strict: true }).withoutDecimals().min(minimum).max(MAX_DIMENSION)

function selectionFields() {
  return {
    startMs: vine.number().withoutDecimals().min(0).max(2_147_483_647),
    endMs: vine.number().withoutDecimals().min(1).max(2_147_483_647),
    coverMs: vine.number({ strict: true }).withoutDecimals().min(0).max(2_147_483_647).optional(),
    crop: vine
      .object({
        format: vine.enum(formats),
        sourceWidth: pixel(2),
        sourceHeight: pixel(2),
        x: pixel(0),
        y: pixel(0),
        width: pixel(2),
        height: pixel(2),
      })
      .optional(),
  }
}

export const remixValidator = vine.compile(
  vine.object({ title: vine.string().trim().minLength(1).maxLength(255), ...selectionFields() })
)
export const editValidator = vine.compile(
  vine.object({ mediaVersion: vine.string().regex(/^[a-f0-9]{64}$/), ...selectionFields() })
)
export const coverValidator = vine.compile(
  vine.object({
    coverVersion: vine.string().regex(/^[a-f0-9]{64}$/),
    coverMs: vine.number({ strict: true }).withoutDecimals().min(0).max(2_147_483_646),
    endMs: vine.number({ strict: true }).withoutDecimals().min(1).max(2_147_483_647),
  })
)
export const keyValidator = vine.compile(vine.object({ key: vine.string().uuid() }))

export function invalidSelection(
  {
    startMs,
    endMs,
    crop,
    coverMs,
  }: { startMs: number; endMs: number; crop?: Crop; coverMs?: number },
  editing = false
) {
  // For a full-length recrop the worker verifies the actual media duration.
  if (
    endMs - startMs < MIN_REMIX_DURATION_MS ||
    (endMs - startMs > MAX_REMIX_DURATION_MS && (!editing || startMs !== 0))
  )
    return 'Choisis un extrait compris entre 0,1 et 60 secondes.'
  if (crop && !validCrop(crop)) return 'Le cadre dépasse l’image ou ne respecte pas le format.'
  if (coverMs !== undefined && (coverMs < startMs || coverMs >= endMs))
    return 'Choisis une couverture dans le passage.'
  return null
}
