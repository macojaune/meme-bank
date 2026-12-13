import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import type { Crop } from '../../shared/remix_crop.js'

export default class VideoEdit extends BaseModel {
  @column({ isPrimary: true })
  declare id: string

  @column()
  declare videoId: string

  @column()
  declare requesterId: string | null

  @column()
  declare idempotencyKey: string

  @column()
  declare sourceVersion: string

  @column()
  declare fingerprint: string

  @column()
  declare startMs: number

  @column()
  declare endMs: number

  @column()
  declare crop: Crop | null

  @column()
  declare coverOnly: boolean

  @column()
  declare coverMs: number | null

  @column()
  declare privateDisk: boolean

  @column()
  declare outputPath: string | null

  @column()
  declare status: 'queued' | 'processing' | 'ready' | 'failed'

  @column()
  declare processingToken: string | null

  @column()
  declare error: string | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
