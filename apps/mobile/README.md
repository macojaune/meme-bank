# MemeBank mobile DEV

Application Expo iOS et Android pour la banque DEV. La galerie, la lecture des vidéos, l’ajout de fichiers et les actions membres utilisent la session web de MemeBank dans une WebView. L’application ajoute les raccourcis Galerie, Ajouter et Mon compte. Le bouton Retour d’Android et le geste de retour d’iOS parcourent l’historique.

Depuis la racine du dépôt avec Node 22 et pnpm 10.20.0 :

    pnpm install --frozen-lockfile
    pnpm --filter @memebank/mobile dev

Ouvrir le projet avec Expo Go compatible avec le SDK 57. Se connecter avec un compte MemeBank DEV dans l’application, puis choisir **Ajouter** pour sélectionner une vidéo avec le sélecteur du téléphone. Les limites, la visibilité et les autorisations sont celles du formulaire web.

Pour vérifier les deux bundles :

    pnpm --filter @memebank/mobile typecheck
    pnpm --filter @memebank/mobile build
