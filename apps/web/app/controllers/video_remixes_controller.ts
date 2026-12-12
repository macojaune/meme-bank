import type { HttpContext } from '@adonisjs/core/http'
import VideoRemix from '#models/video_remix'
import { invalidSelection, keyValidator, remixValidator } from '#validators/video_selection'
import { enqueueRemix, reserveRemix, viewRemix } from '#services/video_remix'

export default class VideoRemixesController {
  async store({ auth, params, request, response }: HttpContext) {
    const { key } = await keyValidator.validate({ key: request.header('Idempotency-Key') })
    const data = await request.validateUsing(remixValidator)
    const error = data.title.includes('\0') ? 'Vérifie le titre.' : invalidSelection(data)
    if (error) return response.unprocessableEntity({ error })

    const result = await reserveRemix(auth.user!.id, params.id, key.toLowerCase(), data)
    if (result.kind === 'not_found') return response.notFound()
    if (result.kind === 'conflict') {
      return response.conflict({ error: 'Cette clé correspond déjà à un autre extrait.' })
    }

    if (result.remix.status === 'queued' && !(await enqueueRemix(result.remix.id))) {
      return response.serviceUnavailable({
        error: 'Le montage est momentanément indisponible. Réessaie cet extrait.',
      })
    }
    await result.remix.refresh()
    return response.status(202).send(viewRemix(result.remix))
  }

  async show({ auth, params, response }: HttpContext) {
    const remix = await VideoRemix.query()
      .where({ id: params.id, requesterId: auth.user!.id })
      .first()
    return remix ? response.ok(viewRemix(remix)) : response.notFound()
  }
}
