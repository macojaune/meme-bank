// A word boundary can replace an apostrophe ("a y"), or the apostrophe
// itself can disappear ("ay"). Never remove arbitrary spaces between words.
function fold(value: string, rank: number) {
  if (rank === 0) return value.normalize('NFC').toLowerCase()
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s'’‘ʼ]+/gu, (part) => (rank === 2 && /['’‘ʼ]/u.test(part) ? '' : ' '))
}

export function searchTerms(query: string) {
  return [0, 1, 2].map((rank) => fold(query, rank).trim())
}

// Map a folded match back to the untouched spelling, including combining
// accents and any repeated spaces. The offsets only concern this result page.
export function originalRange(text: string, term: string, rank: number) {
  const offset = fold(text, rank).indexOf(term)
  if (offset < 0) return null
  let cursor = 0
  let start: number | undefined
  for (const token of text.matchAll(/[\s'’‘ʼ]+|.[\u0300-\u036f]*/gu)) {
    const next = cursor + fold(token[0], rank).length
    if (start === undefined && next > offset) start = token.index
    if (start !== undefined && next >= offset + term.length) {
      return { start, end: token.index + token[0].length }
    }
    cursor = next
  }
  return null
}
