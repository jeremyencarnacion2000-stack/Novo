'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Clipboard, KeyRound, Loader2, Plus, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/lib/i18n'
import { MCP_PLANNING_SCOPES, MCP_SCOPE_DESCRIPTIONS } from '@/lib/mcp/scopes'

type DeviceToken = {
  id: string
  name: string
  tokenPrefix: string
  scopes: string[]
  expiresAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
  createdAt: string
}

type CompanionDevice = {
  id: string
  name: string
  platform: string
  connectedAt: string
  lastVerifiedAt: string
  revokedAt: string | null
  scopes: string[]
}

const COPY = {
  es: {
    eyebrow: 'Acceso de agentes', title: 'Conecta un agente a Novo', description: 'Crea un token personal para que un dispositivo o agente consulte tus tareas pendientes y, solo si lo autorizas, pueda actualizarlas.',
    companionDevices: 'Dispositivos Novo Companion', companionDeviceEmpty: 'Todavía no hay dispositivos vinculados.', companionDeviceConnected: 'Conectado', companionDeviceRevoked: 'Desvinculado', companionDeviceSince: 'Vinculado', companionDeviceVerified: 'Última verificación',
    endpoint: 'Endpoint MCP', tokenName: 'Nombre del dispositivo', namePlaceholder: 'Ej. Codex en mi portátil', readOnly: 'Solo lectura de tareas', taskWrite: 'Permitir crear, actualizar y completar tareas', expiration: 'Expiración', create: 'Crear token', cancel: 'Cancelar', copy: 'Copiar', copied: 'Copiado', oneTime: 'Guarda este token ahora. Por seguridad, Novo no podrá mostrarlo de nuevo.',
    tokenCreated: 'Token creado', configuration: 'Configuración para el cliente', active: 'Tokens activos', empty: 'Aún no hay dispositivos conectados.', revoke: 'Revocar', revoked: 'Revocado', neverUsed: 'Aún no se usó', lastUsed: 'Último uso', expires: 'Vence', security: 'Cada token está vinculado a tu cuenta, tiene alcance limitado y puede revocarse en cualquier momento. No compartas este secreto en chats, capturas o repositorios.',
    readScope: 'Leer tareas pendientes', writeScope: 'Editar tareas', companionPermission: 'Permitir vincular Novo Companion y usar su chat', companionPermissionDetails: 'Autoriza el inicio de sesión de este dispositivo y el chat de IA. No permite editar tareas ni registrar actividad por sí solo.', activityPermission: 'Permitir registrar aplicaciones y tiempos de uso', activityScope: 'Solo aplicación y duración; nunca títulos, texto, rutas o URL.', integrationRead: 'Leer el estado de fuentes conectadas', integrationReadScope: 'integrations:read · Solo consultar las conexiones existentes.', days: { '7': '7 días', '30': '30 días', '90': '90 días' }, error: 'No se pudo completar la acción. Inténtalo de nuevo.',
  },
  en: {
    eyebrow: 'Agent access', title: 'Connect an agent to Novo', description: 'Create a personal token so a device or agent can review pending tasks and, only when you allow it, update them.',
    companionDevices: 'Novo Companion devices', companionDeviceEmpty: 'No devices are linked yet.', companionDeviceConnected: 'Connected', companionDeviceRevoked: 'Unlinked', companionDeviceSince: 'Linked', companionDeviceVerified: 'Last verified',
    endpoint: 'MCP endpoint', tokenName: 'Device name', namePlaceholder: 'e.g. Codex on my laptop', readOnly: 'Read pending tasks only', taskWrite: 'Allow creating, updating, and completing tasks', expiration: 'Expiry', create: 'Create token', cancel: 'Cancel', copy: 'Copy', copied: 'Copied', oneTime: 'Save this token now. Novo cannot show it again for security.',
    tokenCreated: 'Token created', configuration: 'Client configuration', active: 'Active tokens', empty: 'No connected devices yet.', revoke: 'Revoke', revoked: 'Revoked', neverUsed: 'Not used yet', lastUsed: 'Last used', expires: 'Expires', security: 'Each token is tied to your account, has limited scope, and can be revoked at any time. Never share this secret in chats, screenshots, or repositories.',
    readScope: 'Read pending tasks', writeScope: 'Edit tasks', companionPermission: 'Connect Novo Companion and use its chat', companionPermissionDetails: 'Allows this device to sign in and use Novo AI chat. It does not allow task edits or activity capture by itself.', activityPermission: 'Record app usage and duration', activityScope: 'App and duration only; never window titles, text, paths, or URLs.', integrationRead: 'Read connected source status', integrationReadScope: 'integrations:read · View existing connections only.', days: { '7': '7 days', '30': '30 days', '90': '90 days' }, error: 'The action could not be completed. Please try again.',
  },
  fr: {
    eyebrow: 'Accès agent', title: 'Connecter un agent à Novo', description: 'Créez un jeton personnel pour qu’un appareil ou un agent consulte vos tâches en attente et, seulement si vous l’autorisez, les mette à jour.',
    companionDevices: 'Appareils Novo Companion', companionDeviceEmpty: 'Aucun appareil n’est encore associé.', companionDeviceConnected: 'Connecté', companionDeviceRevoked: 'Dissocié', companionDeviceSince: 'Associé', companionDeviceVerified: 'Dernière vérification',
    endpoint: 'Point d’accès MCP', tokenName: 'Nom de l’appareil', namePlaceholder: 'Ex. Codex sur mon portable', readOnly: 'Lecture seule des tâches', taskWrite: 'Autoriser la création et la mise à jour', expiration: 'Expiration', create: 'Créer le jeton', cancel: 'Annuler', copy: 'Copier', copied: 'Copié', oneTime: 'Enregistrez ce jeton maintenant. Novo ne pourra pas l’afficher de nouveau.',
    tokenCreated: 'Jeton créé', configuration: 'Configuration client', active: 'Jetons actifs', empty: 'Aucun appareil connecté.', revoke: 'Révoquer', revoked: 'Révoqué', neverUsed: 'Pas encore utilisé', lastUsed: 'Dernière utilisation', expires: 'Expire', security: 'Chaque jeton est lié à votre compte, limité en portée et révocable à tout moment. Ne partagez jamais ce secret.',
    readScope: 'Lire les tâches en attente', writeScope: 'Modifier les tâches', companionPermission: 'Connecter Novo Companion et utiliser son chat', companionPermissionDetails: 'Autorise la connexion de cet appareil et le chat IA. Ne permet pas à elle seule de modifier les tâches ou de capturer l’activité.', activityPermission: 'Enregistrer les applications et leur durée d’utilisation', activityScope: 'Application et durée uniquement, jamais les titres, textes, chemins ou URL.', integrationRead: 'Lire les sources connectées', integrationReadScope: 'integrations:read · Consulter uniquement les connexions existantes.', days: { '7': '7 jours', '30': '30 jours', '90': '90 jours' }, error: 'Impossible de terminer cette action. Réessayez.',
  },
  de: {
    eyebrow: 'Agentenzugriff', title: 'Agent mit Novo verbinden', description: 'Erstelle ein persönliches Token, damit ein Gerät oder Agent offene Aufgaben einsehen und – nur mit deiner Freigabe – aktualisieren kann.',
    companionDevices: 'Novo Companion-Geräte', companionDeviceEmpty: 'Noch keine Geräte verknüpft.', companionDeviceConnected: 'Verbunden', companionDeviceRevoked: 'Getrennt', companionDeviceSince: 'Verknüpft', companionDeviceVerified: 'Zuletzt überprüft',
    endpoint: 'MCP-Endpunkt', tokenName: 'Gerätename', namePlaceholder: 'z. B. Codex auf meinem Laptop', readOnly: 'Aufgaben nur lesen', taskWrite: 'Erstellen, aktualisieren und abschließen erlauben', expiration: 'Ablauf', create: 'Token erstellen', cancel: 'Abbrechen', copy: 'Kopieren', copied: 'Kopiert', oneTime: 'Speichere dieses Token jetzt. Novo kann es aus Sicherheitsgründen nicht erneut anzeigen.',
    tokenCreated: 'Token erstellt', configuration: 'Client-Konfiguration', active: 'Aktive Tokens', empty: 'Noch keine verbundenen Geräte.', revoke: 'Widerrufen', revoked: 'Widerrufen', neverUsed: 'Noch nicht verwendet', lastUsed: 'Zuletzt verwendet', expires: 'Läuft ab', security: 'Jedes Token ist an dein Konto gebunden, hat begrenzte Berechtigungen und kann jederzeit widerrufen werden. Teile dieses Geheimnis nie.',
    readScope: 'Offene Aufgaben lesen', writeScope: 'Aufgaben bearbeiten', companionPermission: 'Novo Companion verbinden und Chat verwenden', companionPermissionDetails: 'Erlaubt die Anmeldung dieses Geräts und den Novo-KI-Chat. Gewährt allein weder Aufgabenänderungen noch Aktivitätserfassung.', activityPermission: 'Apps und Nutzungsdauer erfassen', activityScope: 'Nur App und Dauer; niemals Fenstertitel, Text, Pfade oder URLs.', integrationRead: 'Status verbundener Quellen lesen', integrationReadScope: 'integrations:read · Nur bestehende Verbindungen ansehen.', days: { '7': '7 Tage', '30': '30 Tage', '90': '90 Tage' }, error: 'Die Aktion konnte nicht abgeschlossen werden. Bitte erneut versuchen.',
  },
} as const

function localizedDate(value: string | null, locale: string) {
  if (!value) return null
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

async function readJsonResponse(response: Response): Promise<Record<string, unknown>> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    throw new Error(`Request failed (${response.status}). Please try again.`)
  }
  try {
    return await response.json() as Record<string, unknown>
  } catch {
    throw new Error(`Request returned an invalid response (${response.status}). Please try again.`)
  }
}

export function SettingsMcpAccess() {
  const { language } = useTranslation()
  const locale = language === 'es' || language === 'fr' || language === 'de' ? language : 'en'
  const copy = COPY[locale]
  const [tokens, setTokens] = useState<DeviceToken[]>([])
  const [devices, setDevices] = useState<CompanionDevice[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [areDevicesLoading, setAreDevicesLoading] = useState(true)
  const [isCreating, setIsCreating] = useState(false)
  const [name, setName] = useState('')
  const [allowTaskWrites, setAllowTaskWrites] = useState(false)
  const [allowCompanion, setAllowCompanion] = useState(false)
  const [allowWorkContext, setAllowWorkContext] = useState(false)
  const [allowWorkExecution,setAllowWorkExecution]=useState(false)
  const [allowDeviceActivity, setAllowDeviceActivity] = useState(false)
  const [allowTwinRead, setAllowTwinRead] = useState(false)
  const [allowProjectsRead, setAllowProjectsRead] = useState(false)
  const [planningScopes, setPlanningScopes] = useState<string[]>([])
  const [allowIntegrationRead, setAllowIntegrationRead] = useState(false)
  const [allowIntegrationSync, setAllowIntegrationSync] = useState(false)
  const [days, setDays] = useState<7 | 30 | 90>(30)
  const [createdToken, setCreatedToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const endpoint = useMemo(() => typeof window === 'undefined' ? '/api/mcp' : `${window.location.origin}/api/mcp`, [])

  const loadTokens = useCallback(async () => {
    setIsLoading(true)
    try {
      const response = await fetch('/api/mcp/tokens', { cache: 'no-store' })
      if (!response.ok) throw new Error('load failed')
      const payload = await readJsonResponse(response)
      setTokens(Array.isArray(payload.tokens) ? payload.tokens as DeviceToken[] : [])
    } catch {
      setError(copy.error)
    } finally {
      setIsLoading(false)
    }
  }, [copy.error])

  const loadDevices = useCallback(async () => {
    setAreDevicesLoading(true)
    try {
      const response = await fetch('/api/companion/devices', { cache: 'no-store' })
      if (!response.ok) throw new Error('load failed')
      const payload = await readJsonResponse(response)
      setDevices(Array.isArray(payload.devices) ? payload.devices as CompanionDevice[] : [])
    } catch {
      setDevices([])
    } finally {
      setAreDevicesLoading(false)
    }
  }, [])

  useEffect(() => { void loadTokens(); void loadDevices() }, [loadTokens, loadDevices])

  const createToken = async () => {
    setError(null)
    setIsCreating(true)
    try {
      const response = await fetch('/api/mcp/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, allowTaskWrites, allowCompanion, allowWorkContext, allowWorkExecution, allowDeviceActivity, allowTwinRead, allowProjectsRead, allowIntegrationRead, allowIntegrationSync, planningScopes, expiresInDays: days }),
      })
      const payload = await readJsonResponse(response)
      if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'create failed')
      if (typeof payload.token !== 'string') throw new Error(copy.error)
      setCreatedToken(payload.token)
      setName('')
      setAllowTaskWrites(false)
      setAllowCompanion(false)
      setAllowWorkExecution(false)
      setAllowProjectsRead(false)
      setAllowDeviceActivity(false)
      setAllowTwinRead(false)
      setPlanningScopes([])
      setAllowIntegrationRead(false)
      setAllowIntegrationSync(false)
      await loadTokens()
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : copy.error)
    } finally {
      setIsCreating(false)
    }
  }

  const revokeToken = async (tokenId: string) => {
    setError(null)
    try {
      const response = await fetch(`/api/mcp/tokens/${tokenId}`, { method: 'DELETE' })
      if (!response.ok) throw new Error('revoke failed')
      await loadTokens()
    } catch {
      setError(copy.error)
    }
  }

  const copySecret = async (value: string) => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  const config = createdToken ? JSON.stringify({
    mcpServers: { novo: { url: endpoint, headers: { Authorization: `Bearer ${createdToken}` } } },
  }, null, 2) : ''

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-28">
      <section className="rounded-[28px] border border-primary/20 bg-primary/[0.055] p-5 shadow-[0_16px_48px_rgba(0,0,0,0.08)] sm:p-7">
        <div className="flex gap-4">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary"><KeyRound className="size-5" /></div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.24em] text-primary/75">{copy.eyebrow}</p>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-foreground">{copy.title}</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-foreground/60">{copy.description}</p>
            <p className="mt-3 max-w-2xl text-xs leading-5 text-foreground/45">Cuando un dispositivo usa el endpoint MCP, Novo registra la acción con tu cuenta, respeta el alcance del token y la convierte en contexto para el Twin. Puedes revocar el acceso en cualquier momento.</p>
          </div>
        </div>
      </section>

      <section className="rounded-[28px] border border-foreground/[0.08] bg-foreground/[0.025] p-5 sm:p-7">
        <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-end">
          <label className="grid gap-2 text-sm font-medium text-foreground/80">
            {copy.tokenName}
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={copy.namePlaceholder} maxLength={60} className="h-11 border-foreground/10 bg-background/40" />
          </label>
          <label className="grid gap-2 text-sm font-medium text-foreground/80">
            {copy.expiration}
            <select value={days} onChange={(event) => setDays(Number(event.target.value) as 7 | 30 | 90)} className="h-11 rounded-xl border border-foreground/10 bg-background/40 px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30">
              <option value={7}>{copy.days['7']}</option><option value={30}>{copy.days['30']}</option><option value={90}>{copy.days['90']}</option>
            </select>
          </label>
        </div>
        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-2xl border border-foreground/[0.07] bg-background/25 p-4">
          <input type="checkbox" checked={allowTaskWrites} onChange={(event) => setAllowTaskWrites(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
          <span><span className="block text-sm font-semibold text-foreground/80">{allowTaskWrites ? copy.taskWrite : copy.readOnly}</span><span className="mt-1 block text-xs leading-5 text-foreground/50">{copy.readScope}{allowTaskWrites ? ` · ${copy.writeScope}` : ''}</span></span>
        </label>
        <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-2xl border border-foreground/[0.07] bg-background/25 p-4">
          <input type="checkbox" checked={allowWorkExecution} disabled={!allowCompanion} onChange={event=>setAllowWorkExecution(event.target.checked)} className="mt-1 accent-primary" />
          <span><span className="block text-sm font-semibold text-foreground/80">{locale==='es'?'Permitir trabajos delegados y contexto de carpetas':'Allow delegated work and chosen folder context'}</span><span className="mt-1 block text-xs leading-5 text-foreground/60">{locale==='es'?'Conecta Novo Companion y elige después los proyectos, el PC y las capacidades en Seguimiento.':'Connect Novo Companion, then choose projects, the PC and capabilities in Following.'}</span></span>
        </label>
        <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-2xl border border-primary/15 bg-primary/[0.035] p-4">
          <input type="checkbox" checked={allowCompanion} onChange={(event) => {setAllowCompanion(event.target.checked);if(!event.target.checked){setAllowWorkExecution(false);setAllowWorkContext(false)}}} className="mt-0.5 size-4 accent-primary" />
          <span><span className="block text-sm font-semibold text-foreground/80">{copy.companionPermission}</span><span className="mt-1 block text-xs leading-5 text-foreground/50">device:connect · ai:chat · {copy.companionPermissionDetails}</span></span>
        </label>
        <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-2xl border border-foreground/[0.07] bg-background/25 p-4">
          <input type="checkbox" checked={allowWorkContext} disabled={!allowCompanion} onChange={event => setAllowWorkContext(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
          <span><span className="block text-sm font-semibold text-foreground/80">{locale === 'es' ? 'Compartir contexto de carpetas elegidas y Codex' : 'Share selected-folder and Codex context'}</span><span className="mt-1 block text-xs leading-5 text-foreground/50">{locale === 'es' ? 'Permite que el Twin relacione proyectos y resúmenes de sesiones. Las rutas y los archivos permanecen en tu PC; ejecutar trabajos se autoriza por separado.' : 'Let the Twin relate projects and session summaries. Paths and files stay on your PC; delegated execution is authorized separately.'}</span></span>
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-foreground/[0.07] bg-background/25 p-4">
            <input type="checkbox" checked={allowProjectsRead} onChange={(event) => setAllowProjectsRead(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
            <span><span className="block text-sm font-semibold text-foreground/80">{locale==='es'?'Leer y relacionar mis proyectos de Novo':'Read and relate my Novo projects'}</span><span className="mt-1 block text-xs leading-5 text-foreground/50">{locale==='es'?'Permite reconocer el mismo proyecto en Novo, tus carpetas, GitHub y Vercel.':'Recognize the same project in Novo, your folders, GitHub and Vercel.'}</span></span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-foreground/[0.07] bg-background/25 p-4">
            <input type="checkbox" checked={allowDeviceActivity} onChange={(event) => setAllowDeviceActivity(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
            <span><span className="block text-sm font-semibold text-foreground/80">{copy.activityPermission}</span><span className="mt-1 block text-xs leading-5 text-foreground/50">device:activity:write · {copy.activityScope}</span></span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-foreground/[0.07] bg-background/25 p-4">
            <input type="checkbox" checked={allowTwinRead} onChange={(event) => setAllowTwinRead(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
            <span><span className="block text-sm font-semibold text-foreground/80">Permitir leer el contexto del Twin</span><span className="mt-1 block text-xs leading-5 text-foreground/50">twin:read</span></span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-foreground/[0.07] bg-background/25 p-4">
            <input type="checkbox" checked={allowIntegrationRead} onChange={(event) => setAllowIntegrationRead(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
            <span><span className="block text-sm font-semibold text-foreground/80">{copy.integrationRead}</span><span className="mt-1 block text-xs leading-5 text-foreground/50">{copy.integrationReadScope}</span></span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-foreground/[0.07] bg-background/25 p-4">
            <input type="checkbox" checked={allowIntegrationSync} onChange={(event) => setAllowIntegrationSync(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
            <span><span className="block text-sm font-semibold text-foreground/80">Permitir sincronizar fuentes conectadas</span><span className="mt-1 block text-xs leading-5 text-foreground/50">integrations:read · integrations:write</span></span>
          </label>
        </div>
        <fieldset className="mt-5 rounded-2xl border border-foreground/10 p-4">
          <legend className="px-2 text-sm font-semibold">{locale === 'es' ? 'Permisos de planificación' : 'Planning permissions'}</legend>
          <p className="mb-3 text-xs text-foreground/60">{locale === 'es' ? 'Cada permiso es opcional. Los cambios propuestos requieren tu confirmación en Novo.' : 'Each permission is optional. Proposed changes require your confirmation in Novo.'}</p>
          <div className="grid gap-2 sm:grid-cols-2">{MCP_PLANNING_SCOPES.filter((scope) => scope !== 'projects:read').map((scope) =>
            <label key={scope} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-primary" checked={planningScopes.includes(scope)}
                onChange={(event) => setPlanningScopes((old) => event.target.checked ? [...old, scope] : old.filter((s) => s !== scope))} />
              <span>{MCP_SCOPE_DESCRIPTIONS[scope]} <span className="block font-mono text-xs text-foreground/50">{scope}</span></span>
            </label>)}</div>
        </fieldset>
        <a href="/settings/mcp/actions" className="mt-4 inline-block text-sm font-semibold text-primary">{locale === 'es' ? 'Revisar cambios de agentes' : 'Review agent changes'}</a>
        {error ? <p role="alert" className="mt-4 text-sm text-red-500">{error}</p> : null}
        <Button onClick={() => void createToken()} disabled={isCreating || !name.trim()} className="mt-5 h-11 rounded-xl px-5">
          {isCreating ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Plus className="mr-2 size-4" />}{copy.create}
        </Button>
      </section>

      {createdToken ? <section className="rounded-[28px] border border-emerald-500/25 bg-emerald-500/[0.06] p-5 sm:p-7" role="status">
        <div className="flex items-center gap-3 text-emerald-600 dark:text-emerald-300"><ShieldCheck className="size-5" /><h3 className="font-bold">{copy.tokenCreated}</h3></div>
        <p className="mt-3 text-sm leading-6 text-foreground/65">{copy.oneTime}</p>
        <div className="mt-4 rounded-2xl border border-foreground/10 bg-background/70 p-3 font-mono text-xs break-all text-foreground/85">{createdToken}</div>
        <div className="mt-5 flex flex-wrap gap-2"><Button variant="outline" onClick={() => void copySecret(createdToken)}><Clipboard className="mr-2 size-4" />{copied ? copy.copied : copy.copy}</Button><Button variant="ghost" onClick={() => setCreatedToken(null)}>{copy.cancel}</Button></div>
        <p className="mt-6 text-xs font-semibold uppercase tracking-[0.16em] text-foreground/45">{copy.configuration}</p>
        <pre className="mt-2 overflow-x-auto rounded-2xl border border-foreground/10 bg-[#101111] p-4 text-xs leading-5 text-[#d9e4dc]">{config}</pre>
      </section> : null}

      <section className="rounded-[28px] border border-foreground/[0.08] bg-foreground/[0.02] p-5 sm:p-7">
        <h3 className="font-bold text-foreground">{copy.companionDevices}</h3>
        {areDevicesLoading ? <div className="flex h-16 items-center justify-center text-foreground/40"><Loader2 className="size-5 animate-spin" /></div> : devices.length === 0 ? <p className="py-6 text-sm text-foreground/45">{copy.companionDeviceEmpty}</p> : <div className="mt-4 divide-y divide-foreground/[0.06]">{devices.map((device) => {
          const isRevoked = Boolean(device.revokedAt)
          return <div key={device.id} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2"><p className="font-semibold text-foreground/85">{device.name}</p><span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold', isRevoked ? 'bg-foreground/[0.08] text-foreground/50' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300')}>{isRevoked ? copy.companionDeviceRevoked : copy.companionDeviceConnected}</span></div>
              <p className="mt-1 text-xs text-foreground/45">{device.platform} · {copy.companionDeviceSince}: {localizedDate(device.connectedAt, locale) ?? '—'} · {copy.companionDeviceVerified}: {localizedDate(device.lastVerifiedAt, locale) ?? '—'}</p>
              <p className="mt-1 font-mono text-[10px] text-foreground/35">{device.scopes.join(' · ')}</p>
            </div>
          </div>
        })}</div>}
      </section>

      <section className="rounded-[28px] border border-foreground/[0.08] bg-foreground/[0.02] p-5 sm:p-7">
        <div className="flex items-center justify-between gap-4"><h3 className="font-bold text-foreground">{copy.active}</h3><code className="rounded-lg bg-foreground/[0.06] px-2 py-1 text-xs text-foreground/60">{endpoint}</code></div>
        {isLoading ? <div className="flex h-24 items-center justify-center text-foreground/40"><Loader2 className="size-5 animate-spin" /></div> : tokens.length === 0 ? <p className="py-8 text-sm text-foreground/45">{copy.empty}</p> : <div className="mt-4 divide-y divide-foreground/[0.06]">{tokens.map((token) => {
          const isRevoked = Boolean(token.revokedAt)
          return <div key={token.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"><div><div className="flex flex-wrap items-center gap-2"><p className="font-semibold text-foreground/85">{token.name}</p>{isRevoked ? <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-bold text-red-500">{copy.revoked}</span> : null}</div><p className="mt-1 font-mono text-xs text-foreground/45">{token.tokenPrefix}••••</p><p className="mt-1 text-xs text-foreground/45">{token.scopes.includes('tasks:write') ? copy.writeScope : copy.readScope} · {copy.expires}: {localizedDate(token.expiresAt, locale) ?? '—'} · {copy.lastUsed}: {localizedDate(token.lastUsedAt, locale) ?? copy.neverUsed}</p></div>{!isRevoked ? <Button variant="ghost" size="sm" onClick={() => void revokeToken(token.id)} className="self-start text-red-500 hover:bg-red-500/10 hover:text-red-500"><Trash2 className="mr-1.5 size-4" />{copy.revoke}</Button> : null}</div>
        })}</div>}
      </section>

      <aside className="flex gap-3 rounded-2xl border border-amber-500/20 bg-amber-500/[0.06] p-4 text-sm leading-6 text-foreground/65"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />{copy.security}</aside>
    </div>
  )
}
