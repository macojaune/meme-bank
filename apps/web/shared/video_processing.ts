export type ProcessingStage = 'transcription' | 'thumbnail' | 'failed' | 'ready'

export const processingLabels: Record<ProcessingStage, string> = {
  transcription: 'Transcription en attente',
  thumbnail: 'Vignette en attente',
  failed: 'Échec de la transcription',
  ready: 'Vidéo prête',
}

export function processingStage(
  skip: boolean,
  transcription: string | null,
  hasThumbnail: boolean
): ProcessingStage {
  if (skip) return 'ready'
  if (transcription === 'failed') return 'failed'
  if (!transcription) return 'transcription'
  return hasThumbnail ? 'ready' : 'thumbnail'
}
