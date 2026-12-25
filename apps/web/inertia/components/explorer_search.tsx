import axios from 'axios'
import { ArrowDownWideNarrow, Search, SlidersHorizontal, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { VIDEO_TERRITORIES } from '../../shared/video_territories'
import { MODES, SORTS, readFilters, type Filters } from '../utils/gallery'

interface Props {
  filters: Filters
  onSearch: (next: Filters, submitted: boolean) => void
}

const historyUrl = '/api/v1/search/history'

export default function ExplorerSearch({ filters, onSearch }: Props) {
  const [draft, setDraft] = useState(filters)
  const [expanded, setExpanded] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [suggestions, setSuggestions] = useState<{ recent: string[]; trending: string[] }>({
    recent: [],
    trending: [],
  })
  const [historyError, setHistoryError] = useState('')
  const historyRequest = useRef<AbortController | null>(null)

  async function history(action: 'load' | 'record' | 'clear', term?: string) {
    historyRequest.current?.abort()
    const controller = new AbortController()
    historyRequest.current = controller
    const { signal } = controller
    try {
      if (action === 'clear') {
        await axios.delete(historyUrl, { signal })
        setSuggestions((previous) => ({ ...previous, recent: [] }))
      }
      const result =
        action === 'record'
          ? await axios.post(historyUrl, { term }, { signal })
          : await axios.get(historyUrl, { signal })
      if (signal.aborted) return
      setSuggestions(result.data)
      setHistoryError('')
    } catch {
      if (!signal.aborted) setHistoryError('Impossible d’actualiser l’historique.')
    }
  }

  useEffect(() => {
    void history('load')
    return () => historyRequest.current?.abort()
  }, [])
  useEffect(() => setDraft(filters), [filters])

  function submit(next: Filters, record = false) {
    const term = next.query.trim()
    if (record && term.length >= 2 && term.length <= 120) void history('record', term)
    if (expanded) {
      setExpanded(false)
      toggle.current?.focus({ preventScroll: true })
    }
    onSearch({ ...next, query: term }, record)
  }

  function collapse() {
    setExpanded(false)
    setDraft({ ...filters, query: draft.query })
    toggle.current?.focus()
  }

  const sortBy = filters.sortBy || (filters.query ? '' : 'newest')
  const active = [
    filters.sortBy &&
      (filters.query || filters.sortBy !== 'newest') &&
      SORTS.find(([id]) => id === filters.sortBy)?.[1],
    filters.region &&
      (VIDEO_TERRITORIES.find(({ id }) => id === filters.region)?.name ?? filters.region),
    filters.since && 'Depuis le ' + filters.since.split('-').reverse().join('/'),
    filters.minViews && filters.minViews + ' vues minimum',
  ].filter(Boolean)
  const suggestionsGroups = [
    ['Recherches récentes', suggestions.recent],
    ['Tendances de la semaine', suggestions.trending],
  ] as const

  return (
    <>
      <form
        id="explore"
        role="search"
        className="sticky top-0 z-20 flex items-center gap-2 bg-paper py-3 md:gap-4 md:py-5"
        onSubmit={(event) => {
          event.preventDefault()
          submit(draft, true)
        }}
      >
        <div className="flex min-w-0 flex-1 items-stretch border-2 border-black bg-white">
          <input
            ref={input}
            type="search"
            aria-label="Rechercher un mème"
            maxLength={500}
            className="min-w-0 flex-1 px-3 py-2 font-semibold md:px-4 md:text-xl"
            placeholder="Cherche une réplique…"
            value={draft.query}
            onChange={(e) => {
              setDraft({ ...draft, query: e.target.value })
              if (!e.target.value && filters.query && !expanded) submit({ ...filters, query: '' })
            }}
          />
          <button
            type="submit"
            className="inline-flex min-h-11 items-center gap-2 border-l-2 border-black bg-lemon px-3 font-black hover:bg-yellow-300 md:px-6"
            aria-label="Chercher"
          >
            <Search size={21} strokeWidth={2.5} aria-hidden="true" />
            <span className="hidden sm:inline">Chercher</span>
          </button>
        </div>
        <button
          type="button"
          ref={toggle}
          aria-controls="explore-options"
          aria-expanded={expanded}
          aria-label={'Filtres et historique' + (active.length ? ' (' + active.length + ')' : '')}
          onClick={() => {
            if (expanded) collapse()
            else {
              setExpanded(true)
              window.scrollTo(0, 0)
            }
          }}
          className="inline-flex min-h-12 items-center justify-center gap-2 border-2 border-black px-2.5 font-bold hover:bg-lagoon aria-expanded:bg-lagoon"
        >
          <SlidersHorizontal aria-hidden="true" size={21} />
          <span className="hidden sm:inline">Filtres</span>
          {active.length > 0 && <span className="bg-lemon px-1 text-sm">{active.length}</span>}
        </button>
      </form>

      <section
        id="explore-options"
        aria-label="Filtres et historique"
        hidden={!expanded}
        className="mb-3 space-y-4 border-b-2 border-black pb-5 text-sm"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            collapse()
          }
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid min-w-0 gap-1 font-bold">
            Territoire
            <select
              form="explore"
              value={draft.region}
              onChange={(e) => setDraft({ ...draft, region: e.target.value })}
              className="h-11 w-full border bg-white px-2 text-base"
            >
              <option value="">Tous les territoires</option>
              {VIDEO_TERRITORIES.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 font-bold">
            Ajouté depuis le
            <input
              form="explore"
              type="date"
              value={draft.since}
              className="h-11 min-w-0 w-full border bg-white px-2 text-base"
              onChange={(e) => setDraft({ ...draft, since: e.target.value })}
            />
          </label>
          <label className="grid min-w-0 gap-1 font-bold">
            Vues minimum
            <input
              form="explore"
              type="number"
              min="0"
              max="999999999"
              className="h-11 w-full border bg-white px-2 text-base"
              value={draft.minViews}
              onChange={(e) => setDraft({ ...draft, minViews: e.target.value })}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" form="explore" className="member-action">
            Appliquer
          </button>
          <button
            type="button"
            className="font-bold underline"
            onClick={() => {
              submit(readFilters())
              input.current?.focus()
            }}
          >
            Tout effacer
          </button>
        </div>
        {suggestionsGroups.map(
          ([label, terms]) =>
            terms.length > 0 && (
              <div key={label} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <strong>{label}</strong>
                {terms.map((term) => (
                  <button
                    type="button"
                    key={term}
                    className="bg-lagoon px-2 py-1 font-semibold hover:underline"
                    onClick={() => submit({ ...draft, query: term }, true)}
                  >
                    {term}
                  </button>
                ))}
              </div>
            )
        )}
        {suggestions.recent.length > 0 && (
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => void history('clear')}
          >
            Effacer mon historique
          </button>
        )}
        {historyError && <p role="alert">{historyError}</p>}
      </section>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-1">
        <div
          role="group"
          aria-label="Types de vidéos"
          className="flex flex-wrap text-[0.8rem] font-bold sm:gap-2 sm:text-sm"
        >
          {MODES.map(([mode, label]) => (
            <button
              type="button"
              key={mode}
              aria-pressed={filters.mode === mode}
              className="min-h-10 px-1.5 hover:underline aria-pressed:bg-lemon sm:px-3"
              onClick={() => submit({ ...filters, query: draft.query, mode })}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="relative ml-auto flex min-h-10 min-w-10 items-center justify-center gap-1 font-bold focus-within:outline-2 focus-within:outline-blue-700">
          <ArrowDownWideNarrow size={17} aria-hidden="true" />
          <select
            aria-label="Ordre des vidéos"
            value={sortBy}
            className="absolute inset-0 w-full text-sm opacity-0 sm:static sm:min-h-10 sm:w-auto sm:opacity-100"
            onChange={(e) =>
              submit({
                ...filters,
                query: draft.query,
                sortBy: e.target.value as Filters['sortBy'],
              })
            }
          >
            {SORTS.filter(([id]) => id || filters.query).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {active.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm font-bold">
          <span>{active.join(' · ')}</span>
          <button
            type="button"
            className="inline-flex items-center gap-1 py-1 underline"
            onClick={() => {
              submit(readFilters())
              input.current?.focus()
            }}
          >
            <X size={15} aria-hidden="true" /> Réinitialiser
          </button>
        </div>
      )}
    </>
  )
}
