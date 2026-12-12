import Navigation from '../components/navigation'
import { useState, type FormEvent } from 'react'
import { Head, Link } from '@inertiajs/react'
import { Button } from '~/components/motion/button/base'
import { Input } from '~/components/motion/input'
import { sendAccountRequest } from '../utils/account_request'

type Preferences = {
  emailNotifications: boolean
  inAppNotifications: boolean
  allowComments: boolean
}
type Section = 'preferences' | 'password' | 'account'
const panel = 'space-y-4 border-t-2 border-black py-5'
const button = 'h-auto rounded-none border-2 border-black bg-lemon px-4 py-2 font-bold text-black'

export default function AccountSettings(preferences: Preferences) {
  const [busy, setBusy] = useState<Section | null>(null)
  const [notice, setNotice] = useState<{ section: Section; message: string } | null>(null)
  async function submit(event: FormEvent<HTMLFormElement>, section: Section) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const body =
      section === 'preferences'
        ? {
            emailNotifications: values.has('emailNotifications'),
            inAppNotifications: values.has('inAppNotifications'),
            allowComments: values.has('allowComments'),
          }
        : section === 'account'
          ? { currentPassword: values.get('currentPassword'), confirmed: values.has('confirmed') }
          : Object.fromEntries(values)
    if (section === 'password' && values.get('password') !== values.get('passwordConfirmation')) {
      setNotice({ section, message: 'Les deux nouveaux mots de passe doivent être identiques.' })
      return
    }
    setBusy(section)
    setNotice(null)
    try {
      await sendAccountRequest(
        '/settings/' + section,
        body,
        section === 'account' ? 'DELETE' : 'PATCH'
      )
      if (section === 'account') {
        window.location.replace('/')
        return
      }
      if (section === 'password') form.reset()
      setNotice({
        section,
        message: section === 'password' ? 'Mot de passe modifié.' : 'Préférences enregistrées.',
      })
    } catch (error) {
      setNotice({
        section,
        message: error instanceof Error ? error.message : 'Enregistrement impossible. Réessaie.',
      })
    } finally {
      setBusy(null)
    }
  }
  function feedback(section: Section) {
    return <p role="status">{notice?.section === section ? notice.message : ''}</p>
  }
  return (
    <Navigation>
      <main id="main-content" tabIndex={-1} className="p-4 text-black sm:p-8">
        <Head title="Paramètres du compte" />
        <div className="mx-auto max-w-2xl space-y-6">
          <Link className="font-bold underline" href="/profile">
            Mon profil
          </Link>
          <h1 className="member-title">Paramètres du compte</h1>
          <form className={panel} onSubmit={(e) => submit(e, 'preferences')}>
            <h2 className="text-xl font-bold">Notifications et confidentialité</h2>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="emailNotifications"
                defaultChecked={preferences.emailNotifications}
              />{' '}
              Recevoir par e-mail le récapitulatif quotidien des corrections de mes vidéos
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="inAppNotifications"
                defaultChecked={preferences.inAppNotifications}
              />
              Recevoir les notifications dans MemeBank
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="allowComments"
                defaultChecked={preferences.allowComments}
              />{' '}
              Autoriser les commentaires sur mes vidéos
            </label>
            <Button type="submit" className={button} disabled={!!busy}>
              Enregistrer mes préférences
            </Button>
            {feedback('preferences')}
          </form>
          <form className={panel} onSubmit={(e) => submit(e, 'password')}>
            <h2 className="text-xl font-bold">Changer mon mot de passe</h2>
            <label className="block">
              Mot de passe actuel
              <Input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <label className="block">
              Nouveau mot de passe (8 caractères minimum)
              <Input
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={256}
                required
              />
            </label>
            <label className="block">
              Confirmer le nouveau mot de passe
              <Input
                name="passwordConfirmation"
                type="password"
                autoComplete="new-password"
                required
              />
            </label>
            <Button type="submit" className={button} disabled={!!busy}>
              Modifier le mot de passe
            </Button>
            {feedback('password')}
          </form>
          <form className={panel} onSubmit={(e) => submit(e, 'account')}>
            <h2 className="text-xl font-bold">Supprimer mon compte</h2>
            <p>
              Ton profil sera supprimé. Tes mèmes publiés resteront dans la banque sous la mention «
              Auteur supprimé ». Tu peux supprimer un mème individuellement avant de fermer ton
              compte.
            </p>
            <label className="block">
              Mot de passe pour supprimer mon compte
              <Input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="confirmed" required /> Je confirme la suppression
              définitive de mon compte.
            </label>
            <Button type="submit" className={button + ' bg-red-200'} disabled={!!busy}>
              Supprimer définitivement mon compte
            </Button>
            {feedback('account')}
          </form>
        </div>
      </main>
    </Navigation>
  )
}
