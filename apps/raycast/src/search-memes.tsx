import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Action,
  ActionPanel,
  Clipboard,
  Grid,
  Icon,
  List,
  Toast,
  getPreferenceValues,
  openExtensionPreferences,
  showInFinder,
  showToast,
} from '@raycast/api'
import { detailMarkdown, duration, readView, summary, views, type View } from './views'
import { usePromise, useCachedState } from '@raycast/utils'
import { transferAttachment } from './attachment'
import { scheduleClipboardExpiry } from './clipboard-expiry'
import { authorizationFor, defaultOrigin } from './auth'
import { createCover, prepareCovers } from './cover'
import { loadThumbnail } from './thumbnail'
import {
  assetUrl,
  catalogOrigin,
  mediaUrl,
  memeUrl,
  orderByRecentIds,
  searchVideos,
  subtitle,
  videoLabels,
  type Video,
} from './catalog'
import { getVideoFile } from './media-cache'
import { readRecentIds, rememberVideo } from './recents'

type Result = Video & { recent?: boolean }

async function recentVideos(base: string, signal?: AbortSignal): Promise<Result[]> {
  const ids = await readRecentIds(base)
  if (!ids.length) return []
  const { data } = await searchVideos(base, '', 1, authorizationFor(base), { ids, signal })
  return orderByRecentIds(ids, data).map((video) => ({ ...video, recent: true }))
}

function VideoItem({
  base,
  video,
  query,
  thumbnail,
  cover,
  mode,
  changeMode,
  refresh,
}: {
  base: string
  video: Video
  query: string
  thumbnail?: string
  cover?: string
  mode: View
  changeMode: (view: View) => void
  refresh: () => void
}) {
  const busy = useRef(false)
  async function useVideo(action: 'paste' | 'copy' | 'finder' | 'path') {
    if (busy.current) return
    busy.current = true
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: 'Préparation de la vidéo…',
    })
    try {
      const url = mediaUrl(base, video)
      const file = await getVideoFile(url, video.title)
      if (action === 'path') {
        await Clipboard.copy(file, { concealed: true })
        await scheduleClipboardExpiry(file, 'text')
        toast.style = Toast.Style.Success
        toast.title = 'Chemin du fichier copié'
        return
      }
      if (action === 'finder') {
        await showInFinder(file)
        await toast.hide()
        return
      }
      const result = await transferAttachment(
        file,
        Clipboard,
        action === 'paste',
        async () => {
          // History is best-effort; the copied attachment is still usable if storage fails.
          try {
            await rememberVideo(base, video.id)
          } catch (error) {
            console.error('Historique MemeBank', error)
          }
        },
        scheduleClipboardExpiry
      )
      if (result !== 'paste-requested') {
        toast.style = Toast.Style.Success
        toast.title =
          result === 'manual-paste' ? 'Fichier copié. Collez-le avec ⌘V.' : 'Fichier vidéo copié'
      } else {
        await toast.hide()
      }
      if (!query) refresh()
    } catch (error) {
      toast.style = Toast.Style.Failure
      toast.title = 'Vidéo indisponible'
      toast.message = error instanceof Error ? error.message : String(error)
    } finally {
      busy.current = false
    }
  }
  const actions = (
    <ActionPanel>
      <Action title="Coller la vidéo" icon={Icon.Clipboard} onAction={() => useVideo('paste')} />
      <Action
        title="Copier le fichier vidéo"
        icon={Icon.CopyClipboard}
        shortcut={{ modifiers: ['cmd'], key: 'c' }}
        onAction={() => useVideo('copy')}
      />
      <Action
        title="Afficher dans le Finder"
        icon={Icon.Finder}
        shortcut={{ modifiers: ['cmd'], key: 'f' }}
        onAction={() => useVideo('finder')}
      />
      <Action
        title="Copier le chemin du fichier"
        icon={Icon.Document}
        shortcut={{ modifiers: ['cmd', 'shift'], key: 'c' }}
        onAction={() => useVideo('path')}
      />
      <ActionPanel.Section>
        <Action.OpenInBrowser
          title="Ouvrir le mème dans le navigateur"
          url={memeUrl(base, video.id)}
          shortcut={{ modifiers: ['cmd'], key: 'o' }}
        />
        <Action.OpenInBrowser
          title="Créer un remix ou recadrer"
          icon={Icon.Pencil}
          url={memeUrl(base, video.id, true)}
          shortcut={{ modifiers: ['cmd', 'shift'], key: 'r' }}
        />
      </ActionPanel.Section>
      <ActionPanel.Section title="Affichage">
        <Action
          title={mode === 'detail' ? 'Afficher la liste compacte' : 'Afficher le détail'}
          icon={Icon.List}
          shortcut={{ modifiers: ['cmd'], key: 'd' }}
          onAction={() => changeMode(mode === 'detail' ? 'compact' : 'detail')}
        />
        <Action
          title={mode === 'grid' ? 'Afficher la liste compacte' : 'Afficher la grille'}
          icon={mode === 'grid' ? Icon.List : Icon.AppWindowGrid2x2}
          shortcut={{ modifiers: ['cmd', 'shift'], key: 'g' }}
          onAction={() => changeMode(mode === 'grid' ? 'compact' : 'grid')}
        />
      </ActionPanel.Section>
    </ActionPanel>
  )
  const icon = thumbnail ? { source: thumbnail, fallback: Icon.FilmStrip } : Icon.FilmStrip
  const common = { id: video.id, title: video.title, actions }
  if (mode === 'grid') return <Grid.Item {...common} content={icon} subtitle={summary(video)} />
  if (mode === 'detail')
    return (
      <List.Item
        {...common}
        icon={icon}
        detail={<List.Item.Detail markdown={detailMarkdown(video, query, cover)} />}
      />
    )
  const labels = videoLabels(video)
  const accessories: List.Item.Accessory[] = labels.slice(0, 3).map((tag) => ({ tag }))
  if (labels.length > 3) {
    accessories.push({ text: '+' + (labels.length - 3), tooltip: labels.slice(3).join(', ') })
  }
  const time = duration(video)
  if (time) accessories.push({ text: time })
  return (
    <List.Item
      {...common}
      icon={icon}
      accessories={accessories}
      subtitle={query || !labels.length ? subtitle(video, query) : undefined}
    />
  )
}

function useThumbnails(base: string, videos: Video[], selected: string | null) {
  const index = Math.max(
    0,
    videos.findIndex((v) => v.id === selected)
  )
  const batch = Math.floor(index / 15)
  const [images, setImages] = useState(new Map<string, string>())
  const cache = useRef(new Map<string, string>())

  useEffect(() => {
    // Keep neighbouring rows ready without downloading the entire paginated catalog.
    const controller = new AbortController()
    const rows = videos.slice(Math.max(0, batch * 15 - 8), batch * 15 + 23)
    const urls = new Set(rows.map((v) => assetUrl(base, v.thumbnailPath)))
    const images = cache.current
    for (const url of images.keys()) if (!urls.has(url)) images.delete(url)
    setImages(new Map(images))
    const queue = [...urls].filter((url): url is string => !!url && !images.has(url))
    async function worker() {
      while (!controller.signal.aborted) {
        const url = queue.shift()
        if (!url) return
        const source = await loadThumbnail(url, controller.signal).catch(() => undefined)
        if (source && !controller.signal.aborted) {
          images.set(url, source)
          setImages(new Map(images))
        }
      }
    }
    for (let i = 0; i < 4; i++) void worker()
    return () => controller.abort()
  }, [base, videos, batch])

  return images
}

function useCover(source?: string) {
  const directory = useRef<Promise<string | undefined> | null>(null)
  const [cover, setCover] = useState<{ source: string; href: string }>()
  useEffect(() => {
    setCover(undefined)
    directory.current ??= prepareCovers().catch(() => undefined)
    if (!source) return
    let cancelled = false
    const pending = directory.current.then((path) =>
      path && !cancelled ? createCover(path, source) : undefined
    )
    void pending
      .then((file) => {
        if (!cancelled && file) setCover({ source, href: file.url.href })
      })
      .catch(() => {})
    return () => {
      cancelled = true
      void pending.then((file) => file?.dispose()).catch(() => {})
    }
  }, [source])
  return cover?.source === source ? cover?.href : undefined
}

function Catalog({ base }: { base: string }) {
  const [searchText, setSearchText] = useState('')
  const query = searchText.trim()
  const [mode, changeMode] = useCachedState<View>('catalog-view:' + base, 'detail')
  const [selected, setSelected] = useState<string | null>(null)
  const abortable = useRef<AbortController | null>(null)
  const { data, error, isLoading, pagination, revalidate } = usePromise(
    (text: string) =>
      async ({ page }: { page: number }) => {
        const signal = abortable.current?.signal
        const [result, recent] = await Promise.all([
          searchVideos(base, text, page + 1, authorizationFor(base), { signal }),
          page === 0 && !text ? recentVideos(base, signal) : [],
        ])
        return { data: [...recent, ...result.data] as Result[], hasMore: result.hasMore }
      },
    [query],
    { abortable, onError: () => {} }
  )
  const videos = useMemo(() => {
    const seen = new Set<string>()
    return (data ?? []).filter(({ id }) => {
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
  }, [data])
  const recent = videos.filter((video) => video.recent)
  const remaining = videos.filter((video) => !video.recent)
  const images = useThumbnails(base, videos, selected)
  const current = videos.find((v) => v.id === selected) ?? videos[0]
  const cover = useCover(
    mode === 'detail' ? images.get(assetUrl(base, current?.thumbnailPath) ?? '') : undefined
  )
  const item = (video: Video) => (
    <VideoItem
      key={video.id}
      base={base}
      query={query}
      video={video}
      thumbnail={images.get(assetUrl(base, video.thumbnailPath) ?? '')}
      cover={video === current ? cover : undefined}
      mode={mode}
      changeMode={changeMode}
      refresh={revalidate}
    />
  )
  const Container = mode === 'grid' ? Grid : List
  const { Section, EmptyView, Dropdown } = Container
  const layout =
    mode === 'grid'
      ? {
          columns: 3,
          aspectRatio: '4/3' as const,
          fit: Grid.Fit.Contain,
          inset: Grid.Inset.Zero,
        }
      : { isShowingDetail: mode === 'detail' && !!videos.length && !error }
  return (
    <Container
      {...layout}
      navigationTitle="MemeBank"
      searchBarPlaceholder="Un titre, une réplique…"
      searchBarAccessory={
        <Dropdown
          key={mode}
          tooltip="Affichage"
          value={mode}
          onChange={(v) => changeMode(readView(v))}
        >
          {Object.entries(views).map(([id, title]) => (
            <Dropdown.Item key={id} value={id} title={title} />
          ))}
        </Dropdown>
      }
      filtering={false}
      throttle
      searchText={searchText}
      selectedItemId={videos.find((v) => v.id === selected)?.id}
      onSelectionChange={setSelected}
      onSearchTextChange={setSearchText}
      isLoading={isLoading}
      pagination={pagination}
    >
      {error ? (
        <EmptyView
          icon={Icon.ExclamationMark}
          title="Catalogue indisponible"
          description={error.message}
          actions={
            <ActionPanel>
              <Action title="Réessayer" icon={Icon.Repeat} onAction={revalidate} />
              <Action
                title="Ouvrir les préférences"
                icon={Icon.Gear}
                onAction={openExtensionPreferences}
              />
            </ActionPanel>
          }
        />
      ) : (
        <>
          {!isLoading && !recent.length && !remaining.length && (
            <EmptyView
              icon={Icon.FilmStrip}
              title={query ? 'Aucune vidéo trouvée' : 'Aucune vidéo publiée'}
              description={
                query ? 'Essayez un autre titre ou quelques mots d’une réplique.' : undefined
              }
            />
          )}
          {recent.length > 0 && (
            <Section title="Dernières vidéos utilisées">{recent.map(item)}</Section>
          )}
          <Section title={query ? undefined : 'Vidéos publiées'}>{remaining.map(item)}</Section>
        </>
      )}
    </Container>
  )
}

export default function Command() {
  const { baseUrl } = getPreferenceValues<{ baseUrl?: string }>()
  try {
    return <Catalog base={catalogOrigin(baseUrl || defaultOrigin)} />
  } catch {
    return (
      <List>
        <List.EmptyView
          title="Adresse de MemeBank invalide"
          description="Saisissez une adresse HTTPS ou une adresse HTTP locale dans les préférences."
          actions={
            <ActionPanel>
              <Action title="Ouvrir les préférences" onAction={openExtensionPreferences} />
            </ActionPanel>
          }
        />
      </List>
    )
  }
}
