import { flags } from '@adonisjs/core/ace'
import GenerateMissingThumbnails from './generate_thumbnails.js'

export default class RegenerateThumbnails extends GenerateMissingThumbnails {
  static commandName = 'thumbnails:regenerate-all'
  static description = 'Regenerate thumbnails except covers selected in the editor'

  @flags.boolean({ description: 'Delete obsolete generated thumbnails after replacement' })
  declare deleteOld: boolean

  async run() {
    await this.queueMedia(true, this.deleteOld)
  }
}
