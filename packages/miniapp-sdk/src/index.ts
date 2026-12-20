export type RuntimeCapability =
  | 'app' | 'lifecycle' | 'navigation' | 'network' | 'storage' | 'filesystem'
  | 'media' | 'device' | 'clipboard' | 'share' | 'auth' | 'permission'
  | 'content' | 'social' | 'commerce' | 'analytics'

export type RuntimeEvent = 'launch' | 'show' | 'hide' | 'error'
export type RuntimeMethod =
  | 'app.getInfo' | 'app.getEnvironment' | 'app.getLaunchOptions'
  | 'lifecycle.onLaunch' | 'lifecycle.onShow' | 'lifecycle.onHide' | 'lifecycle.onError' | 'lifecycle.off'
  | 'navigation.navigateTo' | 'navigation.redirectTo' | 'navigation.navigateBack' | 'navigation.reLaunch' | 'navigation.getCurrentRoute'
  | 'network.request' | 'network.uploadFile' | 'network.downloadFile' | 'network.connectSocket'
  | 'storage.get' | 'storage.set' | 'storage.remove' | 'storage.clear' | 'storage.getInfo'
  | 'filesystem.chooseFile' | 'filesystem.readFile' | 'filesystem.writeTempFile' | 'filesystem.removeTempFile' | 'filesystem.getFileInfo'
  | 'media.chooseImage' | 'media.previewImage' | 'media.chooseVideo' | 'media.getMediaInfo' | 'media.playAudio' | 'media.stopAudio' | 'media.playVideo'
  | 'device.getSystemInfo' | 'device.getNetworkType' | 'device.vibrate' | 'device.setScreenOrientation'
  | 'clipboard.getText' | 'clipboard.setText'
  | 'share.createLink' | 'share.share'
  | 'auth.getAuthState' | 'auth.login' | 'auth.requestUserConsent' | 'auth.revokeGrant'
  | 'permission.getGranted' | 'permission.request' | 'permission.openSettings'
  | 'content.getContent' | 'content.listContent'
  | 'social.follow' | 'social.unfollow' | 'social.createComment' | 'social.listComments'
  | 'commerce.createOrder' | 'commerce.getOrder' | 'commerce.getEntitlements'
  | 'analytics.track'

export interface RuntimeEnvironment {
  runtimeApiVersion: string
  hostVersion: string
  supportedCapabilities: RuntimeCapability[]
}
export interface RuntimeBridge {
  supports(capability: RuntimeCapability): boolean
  isGranted(capability: RuntimeCapability): boolean
  invoke<T>(method: RuntimeMethod, args?: Record<string, unknown>): Promise<T>
}
export interface RuntimeFileRef { id: string; name?: string; mimeType?: string; sizeBytes?: number }
export interface RuntimeStorageInfo { currentSizeBytes: number; limitSizeBytes: number; keys: string[] }
export interface RuntimeSocketTask { id: string }
export interface RuntimeMediaInfo { width?: number; height?: number; durationMs?: number; mimeType?: string; sizeBytes?: number }
export interface RuntimePage<T> { items: T[]; nextCursor?: string | null }
export interface RuntimeAuthState { authenticated: boolean; user?: { id: string; displayName?: string } }
export interface RuntimeOrder { id: string; status: string; amountMinor?: number; currency?: string }

export type RuntimeAnalyticsProperty = string | number | boolean
export type RuntimeAnalyticsProperties = Record<string, RuntimeAnalyticsProperty>

const ANALYTICS_EVENT_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/
const ANALYTICS_PROPERTY_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/
const ANALYTICS_FORBIDDEN_PROPERTY_KEYS = new Set([
  'address', 'email', 'ip', 'location', 'name', 'phone', 'token', 'password',
  'userid', 'visitorid', 'deviceid', 'sessionid', 'accountid', 'cookie', 'authorization',
  'birthdate', 'latitude', 'longitude',
])
const ANALYTICS_MAX_PROPERTIES = 24
const ANALYTICS_MAX_PROPERTY_BYTES = 4096

function validateAnalyticsPayload(
  eventName: string,
  properties: RuntimeAnalyticsProperties = {},
): RuntimeAnalyticsProperties {
  if (!ANALYTICS_EVENT_NAME_PATTERN.test(eventName)) {
    throw new MiniAppRuntimeError('INVALID_ARGUMENT', 'Analytics event names must be 1-64 lowercase snake_case characters')
  }
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
    throw new MiniAppRuntimeError('INVALID_ARGUMENT', 'Analytics properties must be a flat object')
  }
  const entries = Object.entries(properties)
  if (entries.length > ANALYTICS_MAX_PROPERTIES) {
    throw new MiniAppRuntimeError('INVALID_ARGUMENT', 'Analytics events may contain at most 24 properties')
  }
  for (const [key, value] of entries) {
    const normalizedKey = key.toLowerCase().replace(/[_-]/g, '')
    if (!ANALYTICS_PROPERTY_KEY_PATTERN.test(key) || ANALYTICS_FORBIDDEN_PROPERTY_KEYS.has(normalizedKey)) {
      throw new MiniAppRuntimeError('INVALID_ARGUMENT', 'Analytics property key is invalid or contains a prohibited personal-data field')
    }
    if (typeof value === 'string') {
      if (value.length > 256) throw new MiniAppRuntimeError('INVALID_ARGUMENT', 'Analytics string properties are limited to 256 characters')
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new MiniAppRuntimeError('INVALID_ARGUMENT', 'Analytics numeric properties must be finite')
    } else if (typeof value !== 'boolean') {
      throw new MiniAppRuntimeError('INVALID_ARGUMENT', 'Analytics properties must contain only strings, finite numbers, or booleans')
    }
  }
  if (new TextEncoder().encode(JSON.stringify(properties)).byteLength > ANALYTICS_MAX_PROPERTY_BYTES) {
    throw new MiniAppRuntimeError('INVALID_ARGUMENT', 'Analytics properties exceed the 4 KiB payload limit')
  }
  return { ...properties }
}

export class MiniAppRuntimeError extends Error {
  readonly code: 'RUNTIME_UNAVAILABLE' | 'CAPABILITY_UNAVAILABLE' | 'CAPABILITY_DENIED' | 'INVALID_ARGUMENT'
  constructor(code: MiniAppRuntimeError['code'], message: string) {
    super(message)
    this.name = 'MiniAppRuntimeError'
    this.code = code
  }
}

/** Typed, fail-closed facade. The host enforces manifest, consent, gestures, quotas,
 * domain allowlists and call-time authorization. No browser/global fallback exists. */
export class MiniAppRuntime {
  constructor(private readonly bridge?: RuntimeBridge) {}

  private async call<T>(
    capability: RuntimeCapability,
    method: RuntimeMethod,
    args?: Record<string, unknown>,
    options: { grantRequired?: boolean } = {},
  ): Promise<T> {
    if (!this.bridge) throw new MiniAppRuntimeError('RUNTIME_UNAVAILABLE', 'LuckRead MiniApp host bridge is unavailable')
    if (!this.bridge.supports(capability)) throw new MiniAppRuntimeError('CAPABILITY_UNAVAILABLE', `Capability is unavailable: ${capability}`)
    if (options.grantRequired !== false && !this.bridge.isGranted(capability)) {
      throw new MiniAppRuntimeError('CAPABILITY_DENIED', `Capability has not been granted: ${capability}`)
    }
    return this.bridge.invoke<T>(method, args)
  }

  readonly app = {
    getInfo: () => this.call<Record<string, unknown>>('app', 'app.getInfo', undefined, { grantRequired: false }),
    getEnvironment: () => this.call<RuntimeEnvironment>('app', 'app.getEnvironment', undefined, { grantRequired: false }),
    getLaunchOptions: () => this.call<Record<string, unknown>>('app', 'app.getLaunchOptions', undefined, { grantRequired: false }),
  }
  readonly lifecycle = {
    onLaunch: (listener: (payload: unknown) => void) => this.call<string>('lifecycle', 'lifecycle.onLaunch', { listener }, { grantRequired: false }),
    onShow: (listener: (payload: unknown) => void) => this.call<string>('lifecycle', 'lifecycle.onShow', { listener }, { grantRequired: false }),
    onHide: (listener: (payload: unknown) => void) => this.call<string>('lifecycle', 'lifecycle.onHide', { listener }, { grantRequired: false }),
    onError: (listener: (payload: { message: string; stack?: string }) => void) => this.call<string>('lifecycle', 'lifecycle.onError', { listener }, { grantRequired: false }),
    off: (event: RuntimeEvent, subscriptionId: string) => this.call<void>('lifecycle', 'lifecycle.off', { event, subscriptionId }, { grantRequired: false }),
  }
  readonly navigation = {
    navigateTo: (route: string, params?: Record<string, unknown>) => this.call<void>('navigation', 'navigation.navigateTo', { route, params }, { grantRequired: false }),
    redirectTo: (route: string, params?: Record<string, unknown>) => this.call<void>('navigation', 'navigation.redirectTo', { route, params }, { grantRequired: false }),
    navigateBack: (delta = 1) => this.call<void>('navigation', 'navigation.navigateBack', { delta }, { grantRequired: false }),
    reLaunch: (route: string, params?: Record<string, unknown>) => this.call<void>('navigation', 'navigation.reLaunch', { route, params }, { grantRequired: false }),
    getCurrentRoute: () => this.call<string>('navigation', 'navigation.getCurrentRoute', undefined, { grantRequired: false }),
  }
  readonly network = {
    request: <T>(options: { url: string; method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; headers?: Record<string, string>; data?: unknown; timeoutMs?: number }) =>
      this.call<T>('network', 'network.request', { options }),
    uploadFile: (options: { url: string; file: RuntimeFileRef; fieldName?: string; filename?: string; headers?: Record<string, string>; formData?: Record<string, string>; timeoutMs?: number }) =>
      this.call<{ statusCode: number; data: unknown }>('network', 'network.uploadFile', { options }),
    downloadFile: (options: { url: string; headers?: Record<string, string>; timeoutMs?: number }) =>
      this.call<RuntimeFileRef>('network', 'network.downloadFile', { options }),
    connectSocket: (options: { url: string; protocols?: string[]; headers?: Record<string, string>; timeoutMs?: number }) =>
      this.call<RuntimeSocketTask>('network', 'network.connectSocket', { options }),
  }
  readonly storage = {
    get: <T>(key: string) => this.call<T | null>('storage', 'storage.get', { key }, { grantRequired: false }),
    set: (key: string, value: unknown) => this.call<void>('storage', 'storage.set', { key, value }, { grantRequired: false }),
    remove: (key: string) => this.call<void>('storage', 'storage.remove', { key }, { grantRequired: false }),
    clear: () => this.call<void>('storage', 'storage.clear', undefined, { grantRequired: false }),
    getInfo: () => this.call<RuntimeStorageInfo>('storage', 'storage.getInfo', undefined, { grantRequired: false }),
  }
  readonly filesystem = {
    chooseFile: (options: { accept?: string[]; multiple?: boolean }) => this.call<RuntimeFileRef[]>('filesystem', 'filesystem.chooseFile', { options }),
    readFile: (file: RuntimeFileRef) => this.call<string | ArrayBuffer>('filesystem', 'filesystem.readFile', { file }),
    writeTempFile: (data: string | ArrayBuffer, options?: { name?: string; mimeType?: string }) => this.call<RuntimeFileRef>('filesystem', 'filesystem.writeTempFile', { data, options }),
    removeTempFile: (file: RuntimeFileRef) => this.call<void>('filesystem', 'filesystem.removeTempFile', { file }),
    getFileInfo: (file: RuntimeFileRef) => this.call<RuntimeFileInfo>('filesystem', 'filesystem.getFileInfo', { file }),
  }
  readonly media = {
    chooseImage: (options?: { count?: number; source?: 'album' | 'camera' }) => this.call<RuntimeFileRef[]>('media', 'media.chooseImage', { options }),
    previewImage: (options: { urls: string[]; current?: string }) => this.call<void>('media', 'media.previewImage', { options }, { grantRequired: false }),
    chooseVideo: (options?: { source?: 'album' | 'camera'; maxDurationSeconds?: number }) => this.call<RuntimeFileRef>('media', 'media.chooseVideo', { options }),
    getMediaInfo: (file: RuntimeFileRef) => this.call<RuntimeMediaInfo>('media', 'media.getMediaInfo', { file }),
    playAudio: (options: { source: string; loop?: boolean }) => this.call<void>('media', 'media.playAudio', { options }, { grantRequired: false }),
    stopAudio: () => this.call<void>('media', 'media.stopAudio', undefined, { grantRequired: false }),
    playVideo: (options: { source: string; controls?: boolean; autoplay?: boolean }) => this.call<void>('media', 'media.playVideo', { options }, { grantRequired: false }),
  }
  readonly device = {
    getSystemInfo: () => this.call<Record<string, unknown>>('device', 'device.getSystemInfo'),
    getNetworkType: () => this.call<{ networkType: string }>('device', 'device.getNetworkType'),
    vibrate: (options?: { type?: 'short' | 'long' }) => this.call<void>('device', 'device.vibrate', { options }),
    setScreenOrientation: (orientation: 'portrait' | 'landscape') => this.call<void>('device', 'device.setScreenOrientation', { orientation }),
  }
  readonly clipboard = {
    getText: () => this.call<string>('clipboard', 'clipboard.getText'),
    setText: (text: string) => this.call<void>('clipboard', 'clipboard.setText', { text }),
  }
  readonly share = {
    createLink: (options: Record<string, unknown>) => this.call<{ url: string }>('share', 'share.createLink', { options }, { grantRequired: false }),
    share: (options: Record<string, unknown>) => this.call<void>('share', 'share.share', { options }, { grantRequired: false }),
  }
  readonly auth = {
    getAuthState: () => this.call<RuntimeAuthState>('auth', 'auth.getAuthState', undefined, { grantRequired: false }),
    login: (options?: { scopes?: string[] }) => this.call<RuntimeAuthState>('auth', 'auth.login', { options }, { grantRequired: false }),
    requestUserConsent: (options: { purposes: string[]; dataCategories: string[] }) => this.call<{ granted: boolean; grantId?: string }>('auth', 'auth.requestUserConsent', { options }, { grantRequired: false }),
    revokeGrant: (grantId: string) => this.call<void>('auth', 'auth.revokeGrant', { grantId }, { grantRequired: false }),
  }
  readonly permission = {
    getGranted: () => this.call<RuntimeCapability[]>('permission', 'permission.getGranted', undefined, { grantRequired: false }),
    request: (capabilities: RuntimeCapability[]) => this.call<RuntimeCapability[]>('permission', 'permission.request', { capabilities }, { grantRequired: false }),
    openSettings: () => this.call<void>('permission', 'permission.openSettings', undefined, { grantRequired: false }),
  }
  readonly content = {
    getContent: <T = Record<string, unknown>>(id: string) => this.call<T>('content', 'content.getContent', { id }),
    listContent: <T = Record<string, unknown>>(options: { cursor?: string; limit?: number; type?: string }) => this.call<RuntimePage<T>>('content', 'content.listContent', { options }),
  }
  readonly social = {
    follow: (targetId: string) => this.call<void>('social', 'social.follow', { targetId }),
    unfollow: (targetId: string) => this.call<void>('social', 'social.unfollow', { targetId }),
    createComment: (options: { contentId: string; body: string; replyToId?: string }) => this.call<{ id: string }>('social', 'social.createComment', { options }),
    listComments: <T = Record<string, unknown>>(options: { contentId: string; cursor?: string; limit?: number }) => this.call<RuntimePage<T>>('social', 'social.listComments', { options }),
  }
  readonly commerce = {
    createOrder: (options: { productId: string; quantity?: number }) => this.call<RuntimeOrder>('commerce', 'commerce.createOrder', { options }),
    getOrder: (orderId: string) => this.call<RuntimeOrder>('commerce', 'commerce.getOrder', { orderId }),
    getEntitlements: <T = Record<string, unknown>>() => this.call<T[]>('commerce', 'commerce.getEntitlements'),
  }
  readonly analytics = {
    track: async (eventName: string, properties?: RuntimeAnalyticsProperties) => {
      const normalizedProperties = validateAnalyticsPayload(eventName, properties)
      return this.call<void>('analytics', 'analytics.track', { eventName, properties: normalizedProperties }, { grantRequired: false })
    },
  }
}

interface RuntimeFileInfo {
  name: string
  sizeBytes: number
  mimeType?: string
}
