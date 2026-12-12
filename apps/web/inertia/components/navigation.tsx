import { Link, router, usePage } from '@inertiajs/react'
import { Bell, Compass, Library, LogOut, Plus, UserRound } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { useDismiss } from '~/lib/hooks/use-dismiss'

const destinations = [
  { href: '/gallery', label: 'Explorer', Icon: Compass },
  { href: '/dashboard', label: 'Ma collection', Icon: Library },
  { href: '/upload', label: 'Ajouter', Icon: Plus },
]

export default function Navigation({ children }: { children: ReactNode }) {
  const { url, props } = usePage<{
    auth: { user: { fullName: string | null; canReviewReports: boolean } }
  }>()
  const user = props.auth.user
  const path = url.split('?')[0]
  const current = path === '/saved' || path.startsWith('/playlists') ? '/dashboard' : path
  const [open, setOpen] = useState(false)
  const account = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  useDismiss(
    open,
    (reason) => {
      setOpen(false)
      if (reason === 'escape') toggle.current?.focus()
    },
    account,
    { focusOutside: true }
  )

  const initials = user.fullName
    ?.trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
  return (
    <div className="member-area">
      <a href="#main-content" className="skip-link">
        Aller au contenu
      </a>
      <header className="border-b-2 border-black">
        <div className="member-width flex min-h-14 items-center justify-between gap-3 md:min-h-18">
          <Link href="/" className="text-2xl font-black uppercase tracking-tighter md:text-3xl">
            MemeBank
          </Link>
          <nav aria-label="Navigation principale" className="member-nav">
            {destinations.map(({ href, label, Icon }) => (
              <Link
                key={href}
                href={href}
                aria-current={current === href ? 'page' : undefined}
                className={href === '/upload' ? 'member-action' : ''}
              >
                <Icon size={20} aria-hidden="true" strokeWidth={2.5} />
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Link
              href="/notifications"
              aria-label="Notifications"
              aria-current={path === '/notifications' ? 'page' : undefined}
              className="grid size-10 place-items-center hover:bg-lemon aria-[current=page]:bg-lemon"
            >
              <Bell aria-hidden="true" size={21} />
            </Link>
            <div className="relative" ref={account}>
              <button
                type="button"
                ref={toggle}
                aria-label="Menu du compte"
                aria-expanded={open}
                aria-controls={open ? 'account-menu' : undefined}
                onClick={() => setOpen(!open)}
                className="grid size-10 place-items-center rounded-full border-2 border-black bg-lagoon text-sm font-black hover:bg-lemon"
              >
                {initials || <UserRound size={20} aria-hidden="true" />}
              </button>
              {open && (
                <nav
                  aria-label="Mon compte"
                  id="account-menu"
                  className="account-menu"
                  onClick={() => setOpen(false)}
                >
                  <Link href="/profile">Mon profil</Link>
                  <Link href="/dashboard?tab=account">Statistiques et Raycast</Link>
                  <Link href="/settings">Paramètres du compte</Link>
                  {user.canReviewReports && <Link href="/moderation">Signalements</Link>}
                  <button type="button" onClick={() => router.post('/logout')}>
                    <LogOut aria-hidden="true" size={17} /> Déconnexion
                  </button>
                </nav>
              )}
            </div>
          </div>
        </div>
      </header>
      {children}
    </div>
  )
}
