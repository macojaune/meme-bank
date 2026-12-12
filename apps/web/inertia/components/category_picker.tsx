import { useState } from 'react'
import {
  MultiSelect,
  MultiSelectContent,
  MultiSelectEmpty,
  MultiSelectInput,
  MultiSelectItem,
  MultiSelectList,
  MultiSelectTrigger,
  MultiSelectValue,
} from '~/components/motion/multi-select'

export type Category = { id: string; name: string }
export const categoryTagClass = 'border-2 border-black bg-yellow-300 px-3 py-1.5 text-sm font-bold'
// Persisted IDs are UUIDs. Keep each draft selectable until the form is saved.
const draftPrefix = 'new:'

export function categorySelection(values: string[]) {
  const categoryIds: string[] = []
  const newCategories: string[] = []
  for (const value of values) {
    if (value.startsWith(draftPrefix)) newCategories.push(value.slice(draftPrefix.length))
    else categoryIds.push(value)
  }
  return { categoryIds, newCategories }
}

function normalizeName(text: string) {
  return text.trim().toLocaleLowerCase('fr').normalize('NFC')
}

function searchText(text: string) {
  return normalizeName(text).normalize('NFD').replace(/\p{M}/gu, '')
}

export default function CategoryPicker({
  options,
  values,
  canCreate,
  disabled,
  onChange,
}: {
  options: Category[]
  values: string[]
  canCreate: boolean
  disabled: boolean
  onChange: (values: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const { newCategories } = categorySelection(values)
  const candidate = query.trim().normalize('NFC')
  const choices = [...options, ...newCategories.map((name) => ({ id: draftPrefix + name, name }))]
  const atLimit = values.length >= 20
  const canAdd =
    canCreate &&
    !atLimit &&
    candidate.length >= 2 &&
    candidate.length <= 60 &&
    !choices.some(({ name }) => normalizeName(name) === normalizeName(candidate))

  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-black uppercase">Catégories</legend>
      <MultiSelect
        value={values}
        onValueChange={onChange}
        query={query}
        onQueryChange={setQuery}
        disabled={disabled}
        filter={(_, text, [name = '']) => searchText(name).includes(searchText(text))}
        labels={{ removeValue: 'Retirer {label}' }}
      >
        <MultiSelectTrigger className="min-w-0 rounded-none border-2 border-black bg-white text-black focus-within:ring-black">
          <MultiSelectValue
            placeholder=""
            chipClassName={`${categoryTagClass} h-auto rounded-none [clip-path:none]! text-black [&_button]:text-black`}
          />
          <MultiSelectInput
            aria-label="Catégories"
            placeholder={
              canCreate ? 'Rechercher ou ajouter une catégorie' : 'Rechercher une catégorie'
            }
          />
        </MultiSelectTrigger>
        <MultiSelectContent className="rounded-none border-2 border-black bg-white text-black shadow-[4px_4px_0px_black]">
          <MultiSelectList ariaLabel="Catégories existantes" className="max-h-48">
            {choices.map(({ id, name }) => (
              <MultiSelectItem
                key={id}
                value={id}
                disabled={atLimit && !values.includes(id)}
                className="rounded-none text-black data-[active]:bg-yellow-300 data-[selected]:font-bold"
              >
                {name}
              </MultiSelectItem>
            ))}
            {canAdd && (
              <MultiSelectItem
                key={draftPrefix + candidate}
                value={draftPrefix + candidate}
                textValue={candidate}
                className="rounded-none border-t border-black text-black data-[active]:bg-yellow-300"
              >
                Ajouter « {candidate} »
              </MultiSelectItem>
            )}
            <MultiSelectEmpty>
              {choices.length ? 'Aucune catégorie trouvée.' : 'Aucune catégorie disponible.'}
            </MultiSelectEmpty>
          </MultiSelectList>
          {atLimit && (
            <p className="border-t border-black px-3 py-2 text-xs">
              Tu peux sélectionner jusqu’à 20 catégories.
            </p>
          )}
          {canCreate && !atLimit && !query && (
            <p className="border-t border-black px-3 py-2 text-xs">
              Tape un nom pour ajouter une catégorie.
            </p>
          )}
        </MultiSelectContent>
      </MultiSelect>
    </fieldset>
  )
}
