import { test } from '@japa/runner'
import type { Job } from 'bullmq'
import { processEmbeddingJob } from '#jobs/embedding_job'
import type { EmbeddingJobData } from '#jobs/types'
import { getAIServiceFactory, resetAIServiceFactory } from '#services/ai/ai_factory'
import env from '#start/env'

test('only the exact value true lets a queued embedding reach the provider', async ({ assert }) => {
  const original = env.get('EMBEDDINGS_ENABLED')
  const job = {
    id: 'embedding-fixture',
    data: { videoId: 'fixture', transcription: 'Des pommes' },
  } as Job<EmbeddingJobData>
  const calls: string[] = []
  const service = getAIServiceFactory().getEmbeddingService()
  service.healthCheck = async () => {
    calls.push('health')
    return { healthy: true }
  }
  service.generateEmbedding = async (text) => {
    calls.push(text)
    return [0.1, 0.2]
  }

  try {
    for (const value of [undefined, '', 'false', '1', 'yes', 'TRUE', ' true ']) {
      env.set('EMBEDDINGS_ENABLED', value)
      if (value === undefined) delete process.env.EMBEDDINGS_ENABLED
      assert.deepEqual(await processEmbeddingJob(job), { success: true, data: { skipped: true } })
    }
    assert.deepEqual(calls, [])

    env.set('EMBEDDINGS_ENABLED', 'true')
    assert.deepEqual(await processEmbeddingJob(job), {
      success: true,
      data: { videoId: 'fixture', dimensions: 2, embedding: [0.1, 0.2] },
    })
    assert.deepEqual(calls, ['health', job.data.transcription])
  } finally {
    resetAIServiceFactory()
    env.set('EMBEDDINGS_ENABLED', original)
    if (original === undefined) delete process.env.EMBEDDINGS_ENABLED
  }
})
