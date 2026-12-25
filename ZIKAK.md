# ZIKAK dans MemeBank

Le [barème](apps/web/app/services/zikak/rules.ts) fixe les montants des nouveaux gains. Le total affiché et le classement comptent les ZIKAK gagnés sur MemeBank, y compris ceux en attente de transmission. Ils ne donnent pas le solde global.

- Compte activé avec une invitation utilisée, 5 ZIKAK. Une préinscription ne crée aucun compte.
- Première publication d’un fichier ajouté par un membre, 5 ZIKAK. La publication peut être manuelle ou suivre la transcription automatique. Un remix créé par un membre doit être publié lui aussi.
- Premier commentaire d’une personne sur un mème, 2 ZIKAK avec du texte ou 1 sans texte. Les mentions, liens, touches emoji et ℹ️ ne comptent pas comme du texte.
- Le tarif de 3 ZIKAK par correction acceptée reste inutilisé. MemeBank applique les modifications directement sans approbation.

Aucun plafond. Les comptes administrateurs, les exemples du seed, les imports, les likes, les vues, leurs paliers et les téléchargements sont exclus. Les anciennes données de `points_history`, `users.total_points` et les révisions restent en place. Aucun contrôle d'accès ne dépend de ces valeurs.

## Journal et identité

Le serveur écrit le gain dans la transaction de la contribution. Les contraintes uniques persistent après suppression. Une empreinte locale de l’adresse normalisée, protégée par la clé de l’installation, reconnaît un compte recréé. Les empreintes SHA-256 des fichiers d’origine et des montages publiés identifient les copies exactes, même sous un autre titre. Un réencodage externe différent n’est pas une copie binaire. Les fichiers historiques absents ne sont pas crédités comme des publications inédites. Les commentaires supprimés avant le rattrapage ne sont pas reconstitués.

L’invitation peut être transmise manuellement. Seule la consommation réussie d’un lien de réinitialisation envoyé à l’adresse courante prouve sa possession. Les autres adresses sont signalées non vérifiées et peuvent nécessiter un rapprochement dans ZIKAK. Seule la résolution reçoit l’adresse, jamais le lot ou Umami.

## Modération

Quand un administrateur retire le mème publié ou le commentaire d’un autre membre, la transaction inscrit l’opposé du montant initial. La référence du gain ne peut être annulée qu’une fois. Un doublon sans gain, un commentaire ultérieur, la clôture d’un signalement ou une suppression par l’auteur ne provoquent aucun retrait. Supprimer un mème ne pénalise pas les auteurs de ses commentaires. Le produit ne propose pas de rétablissement.

Le total local tient compte du retrait immédiatement. Le worker attend le reçu du gain avant d’envoyer le retrait, y compris si plusieurs workers tournent. Une réponse 422 sur un retrait laisse la ligne en attente avec le code `balance_unavailable`. Le worker vérifie le reçu puis réessaie avec la même référence et le même montant après une minute, puis à intervalles croissants, jusqu’à une heure. Les nouveaux gains continuent de partir. Si le refus persiste, contrôler le solde ZIKAK et la contribution cumulée de l’application. Ne pas modifier le journal manuellement.

## Exploitation

Exécuter les commandes Ace côté serveur dans le conteneur web. La sortie JSON est agrégée. La simulation utilise la même transaction puis l’annule. Aucun événement Umami de rattrapage. Le rattrapage lit les médias historiques du stockage, à prévoir avant l’ouverture des envois. Il considère les comptes déjà créés, les publications et le premier commentaire conservé de chaque membre sur chaque mème. Les dates de création servent de dates historiques lorsque l’instant de publication n’a pas été conservé.

```sh
node ace zikak status
node ace zikak backfill --dry-run
node ace zikak backfill --apply --target <nom-de-base>
node ace zikak retry --dry-run
node ace zikak retry --apply --target <nom-de-base>
```

Sans `--apply`, aucune écriture durable. Vérifier la base, les exclusions et le compteur `unavailable`. Effectuer le rattrapage dès la migration, synchronisation encore coupée, pour réserver les empreintes des fichiers historiques avant les nouveaux dépôts. Après application, une seconde simulation doit donner zéro nouveau gain en l’absence de nouvelles contributions. Contrôler que la base ne contient aucune donnée de recette à transmettre.

Le worker `queue:work all` vérifie le journal toutes les trois secondes quand `ZIKAK_SYNC_ENABLED=true`. Toute autre valeur coupe les envois sans suspendre les gains. Configurer uniquement au runtime serveur `ZIKAK_API_ORIGIN` (HTTPS), `ZIKAK_APPLICATION_ID` (`memebank-dev` sur develop, `memebank-prod` sur main) et `ZIKAK_INTEGRATION_TOKEN`. La première activation lie la base à son application. Le moteur actuel contient les données réelles. En DEV garder la synchronisation coupée, contrôler uniquement le GET d’un lot inconnu et utiliser une instance fictive pour les tests d’écriture.

Un gain correspond à un lot stable. Le worker réclame chaque ligne pour une minute, sans garder de verrou pendant les appels réseau. Après une réponse perdue, il relit le reçu avant de rejouer le lot à l’identique. `queued` attend l’envoi, `pending` attend la résolution d’identité, `retry` indique une panne temporaire. Reprise automatique avec délai progressif jusqu’à une heure. Pour `blocked`, corriger le refus avant de relancer via `retry`. `sent` conserve le reçu validé. Pour suspendre, désactiver le réglage puis redémarrer le worker. Conserver les tables et la clé d’installation même en cas de retour applicatif.
