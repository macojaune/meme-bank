import { router } from '@inertiajs/react'

export function deleteVideo(id: string) {
  const browser = (
    globalThis as { window?: { confirm(message: string): boolean; alert(message: string): void } }
  ).window
  if (!browser?.confirm('Supprimer cette vidéo ? Cette action est irréversible.')) return
  router.delete('/videos/' + id, {
    preserveState: false,
    onError: () => browser.alert('Impossible de supprimer cette vidéo. Réessaie.'),
  })
}
