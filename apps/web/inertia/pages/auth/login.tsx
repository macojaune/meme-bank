import AuthCard from '~/layouts/auth_card'
import { Button } from '~/components/motion/button/base'
import { Input } from '~/components/motion/input'
import { Head, Link, useForm } from '@inertiajs/react'
import { useState, useEffect } from 'react'

export default function Login() {
  const [urlError, setUrlError] = useState<string | null>(null)
  const { data, setData, post, processing, errors } = useForm({
    email: '',
    password: '',
    remember: false as boolean,
  })

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const error = params.get('error')
    if (error === 'invalid') {
      setUrlError('Email ou mot de passe incorrect')
    } else if (error === 'validation') {
      setUrlError('Veuillez remplir tous les champs')
    }
  }, [])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()

    post('/login', {
      preserveScroll: true,
    })
  }

  return (
    <>
      <Head title="Connexion" />

      <AuthCard>
        <div className="text-center mb-8">
          <h1 className="text-3xl sm:text-4xl font-black uppercase tracking-tight">CONNEXION</h1>
          <p className="mt-2 font-medium">Bon retour parmi nous !</p>
        </div>

        {(urlError || (errors as Record<string, string>).general) && (
          <div className="border-4 border-black bg-red-500 p-4 mb-6 shadow-neo-sm">
            <div className="flex items-center gap-2 font-bold text-white uppercase text-sm">
              {urlError || (errors as Record<string, string>).general}
            </div>
          </div>
        )}

        <form action="/login" method="post" onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="email" className="block text-sm font-bold uppercase mb-2 tracking-wide">
              Email
            </label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={data.email}
              onChange={(value) => setData('email', value)}
              classNames={{
                field:
                  'h-auto rounded-none border-4 border-black focus-within:ring-2 focus-within:ring-black',
                input: 'px-4 py-3 font-bold text-black',
              }}
              placeholder="ton@email.com"
            />
            {errors.email && (
              <p className="mt-2 text-sm font-bold text-red-600 uppercase">{errors.email}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="password"
              className="block text-sm font-bold uppercase mb-2 tracking-wide"
            >
              Mot de passe
            </label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={data.password}
              onChange={(value) => setData('password', value)}
              classNames={{
                field:
                  'h-auto rounded-none border-4 border-black focus-within:ring-2 focus-within:ring-black',
                input: 'px-4 py-3 font-bold text-black',
              }}
              placeholder="Ton mot de passe"
            />
            {errors.password && (
              <p className="mt-2 text-sm font-bold text-red-600 uppercase">{errors.password}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                name="remember"
                value="true"
                checked={data.remember}
                onChange={(e) => setData('remember', e.target.checked)}
                className="w-5 h-5 border-4 border-black bg-white appearance-none checked:bg-black cursor-pointer"
              />
              <span className="text-sm font-bold uppercase">Se souvenir de moi pendant 30 jours</span>
            </label>

            <Link href="/forgot-password" className="text-sm font-bold uppercase hover:underline">
              Mot de passe oublié ?
            </Link>
          </div>

          <div className="pt-2">
            <Button
              type="submit"
              disabled={processing}
              className="h-auto w-full rounded-none text-black hover:bg-yellow-400 bg-yellow-400 border-4 border-black px-6 py-4 font-black uppercase text-lg shadow-neo hover:shadow-neo-lg hover:translate-x-[-2px] hover:translate-y-[-2px] transition-[translate,box-shadow,background-color,opacity] disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {processing ? 'Connexion...' : 'SE CONNECTER'}
            </Button>
          </div>
        </form>

        <div className="mt-8 pt-6 border-t-4 border-black">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <span className="text-sm font-bold uppercase">Pas encore de compte ?</span>
            <Link
              href="/register"
              className="bg-black text-white border-4 border-black px-6 py-2 font-bold uppercase text-sm hover:bg-white hover:text-black transition-colors"
            >
              Créer un compte
            </Link>
          </div>
        </div>
      </AuthCard>
    </>
  )
}
