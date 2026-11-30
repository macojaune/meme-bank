export const reportReasons = {
  inappropriate: 'Contenu inapproprié',
  copyright: 'Droits d’auteur',
  spam: 'Spam',
  other: 'Autre motif',
} as const

export type ReportReason = keyof typeof reportReasons
