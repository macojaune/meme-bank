import {
  publicHome,
  shareImageUrl,
  shareTitle,
  siteName,
  siteDescription,
} from '../../shared/public_site'
import { Head, Link } from '@inertiajs/react'
import { FormEvent, useRef, useState } from 'react'
import GalleryPreview, { type PreviewVideo } from '../components/gallery_preview'
import { trackEvent } from '../utils/analytics'
import { submitWaitlist } from '../utils/waitlist'

interface LeaderboardEntry {
  rank: number
  fullName: string
  totalPoints: number
}

interface HomeProps {
  leaderboard: LeaderboardEntry[]
  previewVideos: PreviewVideo[]
  auth?: {
    isLoggedIn: boolean
    user: { id: string; fullName: string } | null
  }
}

type SignupState = 'idle' | 'loading' | 'success' | 'error'

const EMPTY_LEADERBOARD: LeaderboardEntry[] = []
const EMPTY_PREVIEW: PreviewVideo[] = []

function csrfToken() {
  const cookie = document.cookie.split('; ').find((entry) => entry.startsWith('XSRF-TOKEN='))
  return cookie ? decodeURIComponent(cookie.split('=').slice(1).join('=')) : ''
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

export default function Home({
  leaderboard = EMPTY_LEADERBOARD,
  previewVideos = EMPTY_PREVIEW,
  auth,
}: HomeProps) {
  const [email, setEmail] = useState('')
  const [consent, setConsent] = useState(false)
  const [website, setWebsite] = useState('')
  const [signupState, setSignupState] = useState<SignupState>('idle')
  const [signupMessage, setSignupMessage] = useState('')
  const submittingRef = useRef(false)

  async function joinWaitlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current) return
    submittingRef.current = true
    setSignupState('loading')
    setSignupMessage('')
    if (!website) void trackEvent('waitlist_submit')

    try {
      await submitWaitlist({ email, consent, website }, csrfToken())

      if (!website) void trackEvent('waitlist_success')
      setSignupState('success')
      setSignupMessage('Ton adresse est enregistrée. Le questionnaire est aussi dans ton email.')
      setEmail('')
      setConsent(false)
    } catch (error) {
      if (!website) void trackEvent('waitlist_error')
      setSignupState('error')
      setSignupMessage(
        error instanceof Error ? error.message : 'La préinscription a échoué. Réessaie dans un instant.'
      )
    } finally {
      submittingRef.current = false
    }
  }

  return (
    <>
      <Head title="Tous nos mèmes, sans chercher 3 heures">
        <meta name="description" content={siteDescription} />
        <link rel="canonical" href={publicHome} />
        <meta property="og:type" content="website" />
        <meta property="og:locale" content="fr_FR" />
        <meta property="og:site_name" content={siteName} />
        <meta property="og:title" content={shareTitle} />
        <meta property="og:description" content={siteDescription} />
        <meta property="og:url" content={publicHome} />
        <meta property="og:image" content={shareImageUrl} />
        <meta property="og:image:type" content="image/png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:image:alt" content={shareTitle} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={shareTitle} />
        <meta name="twitter:description" content={siteDescription} />
        <meta name="twitter:image" content={shareImageUrl} />
        <meta name="twitter:image:alt" content={shareTitle} />
        <script type="application/ld+json">{JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: siteName,
          url: publicHome,
          inLanguage: 'fr',
          description: siteDescription,
        })}</script>
      </Head>

      <a href="#main-content" className="skip-link">Aller au contenu principal</a>

      <div className="min-h-screen bg-[#fff8e7] text-black">
        <header className="sticky top-0 z-50 border-b-4 border-black bg-[#fff8e7]">
          <nav className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3" aria-label="Navigation principale">
            <Link href="/" className="shrink-0 text-xl font-black uppercase tracking-[-0.04em] sm:text-2xl">
              MemeBank
            </Link>
            <div className="flex min-w-0 items-center gap-2 text-xs font-black uppercase sm:text-sm">
              <a href="#preview" data-umami-event="preview_click" data-umami-event-location="header" className="hidden px-2 py-2 hover:underline sm:inline">Voir les mèmes</a>
              {auth?.isLoggedIn ? (
                <>
                  <Link href="/gallery" className="hidden px-2 py-2 hover:underline md:inline">Galerie</Link>
                  <Link href="/dashboard" className="btn-neo-ghost px-3 py-2">Mon compte</Link>
                </>
              ) : null}
              <a href="#waitlist" data-umami-event="beta_cta_click" data-umami-event-location="header" className="btn-neo-yellow whitespace-nowrap px-3 py-2 sm:px-4">Rejoindre la bêta</a>
            </div>
          </nav>
        </header>

        <main id="main-content">
          <section className="border-b-4 border-black px-4 py-14 sm:py-20 lg:py-24">
            <div className="mx-auto grid max-w-7xl items-end gap-10 lg:grid-cols-12">
              <div className="lg:col-span-8">
                <h1 className="max-w-[10ch] text-[clamp(3.4rem,10vw,7.5rem)] font-black uppercase leading-[0.84] tracking-[-0.04em]">
                  Tous nos mèmes, sans chercher 3 heures.
                </h1>
              </div>
              <div className="lg:col-span-4 lg:pb-2">
                <p className="max-w-[34rem] text-lg font-semibold leading-7 sm:text-xl">
                  MemeBank rassemble les mèmes vidéo des Antilles-Guyane pour les retrouver, les regarder et les transmettre sans perdre la rèf.
                </p>
                <div className="mt-7 flex flex-col gap-3 sm:flex-row lg:flex-col xl:flex-row">
                  <a href="#waitlist" data-umami-event="beta_cta_click" data-umami-event-location="hero" className="btn-neo-yellow inline-flex items-center justify-center gap-2 px-6 py-4 font-black uppercase">
                    Rejoindre la bêta <ArrowIcon />
                  </a>
                  <a href="#preview" data-umami-event="preview_click" data-umami-event-location="hero" className="btn-neo-ghost inline-flex items-center justify-center gap-2 px-6 py-4 font-black uppercase">
                    Voir l’aperçu
                  </a>
                </div>
              </div>
            </div>
          </section>

          <section className="grid border-b-4 border-black lg:grid-cols-3">
            <div className="border-b-4 border-black bg-[#ffd600] p-7 lg:border-b-0 lg:border-r-4">
              <p className="text-2xl font-black uppercase">Tape la phrase. Retrouve le mème.</p>
              <p className="mt-3 font-semibold leading-6">Une punchline, un nom, un bout de créole. MemeBank fouille la banque à ta place.</p>
            </div>
            <div className="border-b-4 border-black bg-white p-7 lg:border-b-0 lg:border-r-4">
              <p className="text-2xl font-black uppercase">On transcrit. On corrige.</p>
              <p className="mt-3 font-semibold leading-6">Chaque vidéo devient cherchable mot par mot. La communauté corrige les ratés et ajoute le contexte qui manque.</p>
            </div>
            <div className="bg-[#22d3ee] p-7">
              <p className="text-2xl font-black uppercase">Pas de rèf sans crédits.</p>
              <p className="mt-3 font-semibold leading-6">Les noms et les @ restent attachés à la vidéo. On partage sans effacer les personnes qui ont créé ou fait vivre le mème.</p>
            </div>
          </section>

          <GalleryPreview videos={previewVideos} />

          <section id="waitlist" className="scroll-mt-20 border-b-4 border-black bg-[#ffd600] px-4 py-14 sm:py-20">
            <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-6">
                <h2 className="max-w-[10ch] text-5xl font-black uppercase leading-[0.9] tracking-[-0.04em] sm:text-7xl">Entre dans le premier cercle.</h2>
                <p className="mt-6 max-w-xl text-lg font-semibold leading-7">
                  Laisse ton email. Tu recevras le questionnaire de qualification, puis les nouvelles utiles sur l’ouverture de la bêta. Les accès partiront par petits groupes.
                </p>
                <a
                  href="https://tally.so/r/0QWer6?source=landing-direct&utm_source=memebank&utm_medium=website&utm_campaign=beta"
                  data-umami-event="questionnaire_click"
                  data-umami-event-location="waitlist"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-6 inline-block font-black underline decoration-4 underline-offset-4 hover:no-underline"
                >
                  Trop pressé·e ?! Remplis le questionnaire direct →
                </a>
              </div>

              <form onSubmit={joinWaitlist} className="relative border-4 border-black bg-[#fff8e7] p-5 shadow-neo-xl sm:p-8 lg:col-span-6" noValidate>
                <label htmlFor="waitlist-email" className="block text-lg font-black uppercase">Ton email</label>
                <input
                  id="waitlist-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="toi@exemple.com"
                  className="mt-3 w-full border-4 border-black bg-white px-4 py-4 text-lg font-bold outline-none focus:outline focus:outline-4 focus:outline-offset-2 focus:outline-[#22d3ee]"
                  disabled={signupState === 'loading'}
                />

                <div className="absolute -left-[9999px]" aria-hidden="true">
                  <label htmlFor="waitlist-website">Site web</label>
                  <input id="waitlist-website" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
                </div>

                <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm font-semibold leading-5">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(event) => setConsent(event.target.checked)}
                    required
                    className="mt-0.5 h-5 w-5 shrink-0 accent-black"
                    disabled={signupState === 'loading'}
                  />
                  <span>J’accepte de recevoir les informations liées à la bêta MemeBank. Je pourrai me désinscrire à tout moment.</span>
                </label>

                <button
                  type="submit"
                  disabled={signupState === 'loading' || !email || !consent}
                  className="mt-6 inline-flex w-full items-center justify-center gap-2 border-4 border-black bg-black px-6 py-4 text-base font-black uppercase text-white transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {signupState === 'loading' ? 'Inscription en cours…' : 'Rejoindre la bêta'}
                  {signupState !== 'loading' ? <ArrowIcon /> : null}
                </button>

                <div aria-live="polite" className="mt-4 min-h-6 text-sm font-bold">
                  {signupMessage ? (
                    <p className={signupState === 'error' ? 'text-red-700' : 'text-green-800'}>{signupMessage}</p>
                  ) : null}
                </div>
              </form>
            </div>
          </section>

          {leaderboard.length > 0 ? (
            <section className="border-b-4 border-black bg-[#22d3ee] px-4 py-12">
              <div className="mx-auto max-w-7xl">
                <h2 className="text-3xl font-black uppercase">Celles et ceux qui enrichissent déjà l’archive</h2>
                <ol className="mt-7 grid gap-3 md:grid-cols-5">
                  {leaderboard.map((person) => (
                    <li key={person.rank} className="border-4 border-black bg-white p-4 shadow-neo-sm">
                      <span className="text-sm font-black">#{person.rank}</span>
                      <p className="mt-2 truncate font-black">{person.fullName}</p>
                      <p className="mt-1 text-sm font-bold">{person.totalPoints.toLocaleString('fr-FR')} points</p>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          ) : null}
        </main>

        <footer className="bg-black px-4 py-10 text-white">
          <p className="mb-8 text-center text-sm font-bold sm:text-base">
            Posté entre 2 scroll par{' '}
            <a
              href="https://marvinl.com"
              target="_blank"
              rel="noreferrer"
              className="text-[#ffd600] underline decoration-2 underline-offset-4 hover:text-[#22d3ee]"
            >
              MarvinL.com
            </a>
          </p>
          <div className="mx-auto flex max-w-7xl flex-col justify-between gap-5 sm:flex-row sm:items-end">
            <p className="text-3xl font-black uppercase tracking-[-0.04em]">MemeBank</p>
            <div className="text-sm font-semibold text-neutral-300 sm:text-right">
              <p>Une archive culturelle en construction depuis la Guadeloupe.</p>
              <p className="mt-1">
                © 2026 MemeBank ·{' '}
                <a
                  href="https://macojaune.com/macomisyon"
                  data-umami-event="macomisyon_click"
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-4 hover:text-[#22d3ee]"
                >
                  Maco’misyon
                </a>
              </p>
            </div>
          </div>
        </footer>
      </div>
    </>
  )
}
