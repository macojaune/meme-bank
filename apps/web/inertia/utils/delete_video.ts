import { router } from '@inertiajs/react'
import type { CollectionTab } from '../../shared/video_collection.js'

export function deleteVideo(
  id: string,
  collection?: { tab: CollectionTab; onDeleted: () => void }
) {
  const browser = (
    globalThis as { window?: { confirm(message: string): boolean; alert(message: string): void } }
  ).window
  if (!browser?.confirm('Supprimer cette vidéo ? Cette action est irréversible.')) return
  router.delete('/videos/' + id, {
    data: collection ? { collectionTab: collection.tab } : {},
    preserveState: !!collection,
    preserveScroll: !!collection,
    onSuccess: collection?.onDeleted,
    onError: () => browser.alert('Impossible de supprimer cette vidéo. Réessaie.'),
  })
}
