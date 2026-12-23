import type { HttpContext } from '@adonisjs/core/http'
import hash from '@adonisjs/core/services/hash'
import db from '@adonisjs/lucid/services/db'
import vine from '@vinejs/vine'
import User from '#models/user'
import UserSetting from '#models/user_setting'

const preferences = vine.compile(
  vine.object({
    emailNotifications: vine.boolean(),
    inAppNotifications: vine.boolean().optional(),
    allowComments: vine.boolean(),
  })
)
const newPassword = vine.compile(
  vine.object({
    currentPassword: vine.string().minLength(1),
    password: vine.string().minLength(8).maxLength(256),
    passwordConfirmation: vine.string().sameAs('password'),
  })
)
const deletion = vine.compile(
  vine.object({
    currentPassword: vine.string().minLength(1),
    confirmed: vine.literal(true),
  })
)

export default class AccountSettingsController {
  async show({ auth, inertia, response }: HttpContext) {
    const settings = await UserSetting.findBy('userId', auth.user!.id)
    response.header('Cache-Control', 'private, no-store')
    return inertia.render('account_settings', {
      emailNotifications: settings?.emailNotifications ?? true,
      inAppNotifications: settings?.inAppNotifications ?? true,
      allowComments: settings?.allowComments ?? true,
    })
  }

  async preferences({ auth, request, response }: HttpContext) {
    const fields = await request.validateUsing(preferences)
    await db.transaction(async (trx) => {
      const user = await User.query({ client: trx })
        .where('id', auth.user!.id)
        .forUpdate()
        .firstOrFail()
      await UserSetting.updateOrCreate({ userId: user.id }, fields, { client: trx })
    })
    return response.noContent()
  }

  async password({ auth, request, response }: HttpContext) {
    const fields = await request.validateUsing(newPassword)
    const updated = await db.transaction(async (trx) => {
      const user = await User.query({ client: trx })
        .where('id', auth.user!.id)
        .forUpdate()
        .firstOrFail()
      if (!(await hash.verify(user.password, fields.currentPassword))) return false
      await user
        .merge({ password: fields.password, resetToken: null, resetTokenExpiresAt: null })
        .save()
      await trx.from('remember_me_tokens').where('tokenable_id', user.id).delete()
      return true
    })
    return updated
      ? response.noContent()
      : response.unprocessableEntity({ message: 'Mot de passe actuel incorrect.' })
  }

  async destroy({ auth, request, response }: HttpContext) {
    const fields = await request.validateUsing(deletion)
    const removed = await db.transaction(async (trx) => {
      const user = await User.query({ client: trx })
        .where('id', auth.user!.id)
        .forUpdate()
        .firstOrFail()
      if (!(await hash.verify(user.password, fields.currentPassword))) return false
      await trx.from('beta_invitations').where('email', user.email.trim().toLowerCase()).delete()
      await trx.from('views').where('user_id', user.id).delete()
      await trx.rawQuery(
        `update videos set like_count = greatest(0, like_count - 1)
        where id in (select video_id from likes where user_id = ?)`,
        [user.id]
      )
      await user.delete()
      return true
    })
    if (!removed) return response.unprocessableEntity({ message: 'Mot de passe actuel incorrect.' })
    await auth.use('web').logout()
    return response.noContent()
  }
}
