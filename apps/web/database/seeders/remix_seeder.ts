import { randomUUID } from 'node:crypto'
import Category from '#models/category'
import Person from '#models/person'
import Tag from '#models/tag'
import { BaseSeeder } from '@adonisjs/lucid/seeders'
import Video from '#models/video'
import User from '#models/user'
import { enqueueRemix, reserveRemix } from '#services/video_remix'

// Use only the bundled 360 × 640 fixture owned by the demo account.
// Re-running the seed reuses the same private render and never publishes it.
export default class RemixSeeder extends BaseSeeder {
  static environment = ['development', 'test']

  async run() {
    const owner = await User.findBy('email', 'seed@memebank.invalid')
    if (!owner) return
    const source = await Video.query()
      .where({
        userId: owner.id,
        filePath: 'videos/6c7b74c8-c992-4d80-86ef-4835b049a7e4.mp4',
      })
      .first()
    if (!source) return

    const category = await Category.firstOrCreate({ slug: 'interview' }, { name: 'Interview' })
    const tag = await Tag.firstOrCreate({ slug: 'le-carbet' }, { name: 'Le Carbet' })
    const person = await Person.firstOrCreate({ name: 'Invité de démonstration' })
    const insert = this.client.getWriteClient()
    for (const [table, column, value] of [
      ['video_categories', 'category_id', category.id],
      ['video_tags', 'tag_id', tag.id],
      ['video_persons', 'person_id', person.id],
    ]) {
      await insert(table)
        .insert({ id: randomUUID(), video_id: source.id, [column]: value, created_at: new Date() })
        .onConflict(['video_id', column])
        .ignore()
    }

    const result = await reserveRemix(owner.id, source.id, '08987349-82f3-4f71-a003-2ccdc85f0bae', {
      title: 'Exemple de remix privé · Le regard',
      startMs: 14_000,
      endMs: 17_000,
      coverMs: 15_000,
      crop: {
        format: '9:16',
        sourceWidth: 360,
        sourceHeight: 640,
        x: 48,
        y: 96,
        width: 216,
        height: 384,
      },
    })
    if (result.kind === 'reserved' && result.remix.status === 'queued') {
      if (!(await enqueueRemix(result.remix.id)))
        throw new Error('Remix seed could not reach Redis')
    }
  }
}
