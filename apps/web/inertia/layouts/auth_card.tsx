import { Link } from '@inertiajs/react'
import type { ReactNode } from 'react'

export default function AuthCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-[#fff8e7] text-black">
      <a href="#main-content" className="skip-link">
        Aller au contenu principal
      </a>
      <header className="border-b-4 border-black">
        <nav
          aria-label="Navigation principale"
          className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3"
        >
          <Link href="/" className="text-xl font-black uppercase tracking-[-0.04em] sm:text-2xl">
            MemeBank
          </Link>
          <Link href="/" className="btn-neo-ghost px-3 py-2 text-sm font-black uppercase">
            Accueil
          </Link>
        </nav>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="grid flex-1 place-items-center px-4 py-8 sm:py-12"
      >
        <div className="w-full max-w-lg border-4 border-black bg-white p-5 shadow-neo-xl sm:p-8">
          {children}
        </div>
      </main>
    </div>
  )
}
