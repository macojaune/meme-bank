import { BaseCommand, args, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import { validate as isUuid } from 'uuid'
import Video from '#models/video'
import { completeVideoMedia, inspectMedia } from '#services/video_metadata'

export default class BackfillMedia extends BaseCommand {
  static commandName = 'media:backfill'
  static description = 'Vérifier et compléter les miniatures et durées sans transcription'
  static options: CommandOptions = { startApp: true }

  @args.string({ description: 'UUID d’une vidéo à reprendre', required: false })
  declare videoId?: string

  @flags.boolean({ description: 'Inventaire seul, activé par défaut' })
  declare dryRun: boolean

  @flags.boolean({ description: 'Appliquer les réparations puis contrôler chaque vidéo' })
  declare apply: boolean

  @flags.boolean({ description: 'Inclure les brouillons privés' })
  declare includePrivate: boolean

  async run() {
    if ((this.apply && this.dryRun) || (this.videoId && !isUuid(this.videoId))) {
      this.logger.error('Vérifier l’UUID et choisir entre --dry-run et --apply.')
      this.exitCode = 1
      return
    }

    const query = Video.query().orderBy('id')
    if (!this.includePrivate) query.where('is_published', true)
    if (this.videoId) query.where('id', this.videoId)
    const videos = await query
    const report = {
      mode: this.apply ? 'apply' : 'dry-run',
      scanned: videos.length,
      missingThumbnails: 0,
      missingDurations: 0,
      repairedThumbnails: 0,
      repairedDurations: 0,
      unchanged: 0,
      failed: [] as string[],
    }
    if (this.videoId && !videos.length) {
      this.logger.error('Vidéo introuvable dans le périmètre choisi.')
      report.failed.push(this.videoId)
    }
    for (const video of videos) {
      try {
        const gaps = await inspectMedia(video)
        if (!gaps.thumbnail && !gaps.duration) {
          report.unchanged++
          continue
        }
        if (gaps.thumbnail) report.missingThumbnails++
        if (gaps.duration) report.missingDurations++
        this.logger.info(
          [video.id, gaps.thumbnail && 'miniature', gaps.duration && 'durée']
            .filter(Boolean)
            .join(' ')
        )
        if (!this.apply) continue
        const changed = await completeVideoMedia(video, gaps)
        const remaining = await inspectMedia(await Video.findOrFail(video.id))
        if (remaining.duration || remaining.thumbnail) throw new Error('Incomplete media')
        if (changed.thumbnail) report.repairedThumbnails++
        if (changed.duration) report.repairedDurations++
      } catch (error) {
        report.failed.push(video.id)
        const code = (error as NodeJS.ErrnoException).code ?? 'media'
        this.logger.error('Échec ' + video.id + ' (' + code + ')')
      }
    }
    this.logger.info(JSON.stringify(report))
    if (report.failed.length) this.exitCode = 1
  }
}
