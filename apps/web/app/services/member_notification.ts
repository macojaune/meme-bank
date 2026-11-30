import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Notification from '#models/notification'
import UserSetting from '#models/user_setting'

const titles = {
  follow: 'Un membre te suit',
  like: 'Un membre a aimé ton mème',
  comment: 'Un membre a commenté ton mème',
  correction: 'La transcription de ton mème a été corrigée',
}

type Activity = { recipientId: string | null; actorId: string } & (
  | { type: 'follow' }
  | { type: 'like' | 'comment' | 'correction'; videoId: string }
)

export async function notifyMember(client: TransactionClientContract, activity: Activity) {
  const { recipientId, actorId, type } = activity
  if (!recipientId || recipientId === actorId) return
  const settings = await UserSetting.query({ client }).where('user_id', recipientId).first()
  if (settings?.inAppNotifications === false) return
  const videoId = activity.type === 'follow' ? null : activity.videoId
  // Toggling the same reaction or following again shouldn't refill the member's inbox.
  if (type === 'follow' || type === 'like') {
    const previous = Notification.query({ client })
      .where('user_id', recipientId)
      .where('actor_id', actorId)
      .where('type', type)
    if (videoId) previous.where('resource_id', videoId)
    if (await previous.first()) return
  }
  await Notification.create(
    {
      userId: recipientId,
      actorId,
      type,
      title: titles[type],
      resourceType: videoId ? 'video' : null,
      resourceId: videoId,
      deliveryStatus: 'sent',
    },
    { client }
  )
}
