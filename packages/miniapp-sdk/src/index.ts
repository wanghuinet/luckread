export type RuntimeCapability =
  | 'app'
  | 'lifecycle'
  | 'navigation'
  | 'network'
  | 'storage'
  | 'filesystem'
  | 'media'
  | 'device'
  | 'clipboard'
  | 'share'
  | 'auth'
  | 'permission'
  | 'content'
  | 'social'
  | 'commerce'
  | 'analytics'

export type RuntimeMethod =
  | 'app.getInfo'
  | 'app.getEnvironment'
  | 'app.getLaunchOptions'
  | 'navigation.navigateTo'
  | 'navigation.redirectTo'
  | 'navigation.navigateBack'
  | 'navigation.reLaunch'
  | 'navigation.getCurrentRoute'
  | 'network.request'
  | 'storage.get'
  | 'storage.set'
  | 'storage.remove'
  | 'storage.clear'
  | 'share.createLink'
  | 'share.share'
  | 'permission.getGranted'
  | 'permission.request'
  | 'permission.openSettings'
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

export class MiniAppRuntimeError extends Error {
  readonly code: 'RUNTIME_UNAVAILABLE' | 'CAPABILITY_UNAVAILABLE' | 'CAPABILITY_DENIED'

  constructor(code: MiniAppRuntimeError['code'], message: string) {
    super(message)
    this.name = 'MiniAppRuntimeError'
    this.code = code
  }
}

/**
 * Typed, fail-closed SDK facade for the LuckRead MiniApp host bridge.
 *
 * The host remains responsible for validating manifests, network allowlists,
 * quotas, user gestures, consent, and call-time authorization. The SDK never
 * falls back to browser globals or internal platform endpoints.
 */
export class MiniAppRuntime {
  constructor(private readonly bridge?: RuntimeBridge) {}

  private async call<T>(
    capability: RuntimeCapability,
    method: RuntimeMethod,
    args?: Record<string, unknown>,
    options: { grantRequired?: boolean } = {},
  ): Promise<T> {
    if (!this.bridge) {
      throw new MiniAppRuntimeError('RUNTIME_UNAVAILABLE', 'LuckRead MiniApp host bridge is unavailable')
    }
    if (!this.bridge.supports(capability)) {
      throw new MiniAppRuntimeError('CAPABILITY_UNAVAILABLE', `Capability is unavailable: ${capability}`)
    }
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

  readonly navigation = {
    navigateTo: (route: string, params?: Record<string, unknown>) =>
      this.call<void>('navigation', 'navigation.navigateTo', { route, params }, { grantRequired: false }),
    redirectTo: (route: string, params?: Record<string, unknown>) =>
      this.call<void>('navigation', 'navigation.redirectTo', { route, params }, { grantRequired: false }),
    navigateBack: (delta = 1) =>
      this.call<void>('navigation', 'navigation.navigateBack', { delta }, { grantRequired: false }),
    reLaunch: (route: string, params?: Record<string, unknown>) =>
      this.call<void>('navigation', 'navigation.reLaunch', { route, params }, { grantRequired: false }),
    getCurrentRoute: () => this.call<string>('navigation', 'navigation.getCurrentRoute', undefined, { grantRequired: false }),
  }

  readonly network = {
    request: <T>(options: {
      url: string
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
      headers?: Record<string, string>
      data?: unknown
      timeoutMs?: number
    }) => this.call<T>('network', 'network.request', { options }),
  }

  readonly storage = {
    get: <T>(key: string) => this.call<T | null>('storage', 'storage.get', { key }, { grantRequired: false }),
    set: (key: string, value: unknown) =>
      this.call<void>('storage', 'storage.set', { key, value }, { grantRequired: false }),
    remove: (key: string) => this.call<void>('storage', 'storage.remove', { key }, { grantRequired: false }),
    clear: () => this.call<void>('storage', 'storage.clear', undefined, { grantRequired: false }),
  }

  readonly share = {
    createLink: (options: Record<string, unknown>) =>
      this.call<{ url: string }>('share', 'share.createLink', { options }, { grantRequired: false }),
    share: (options: Record<string, unknown>) =>
      this.call<void>('share', 'share.share', { options }, { grantRequired: false }),
  }

  readonly permission = {
    getGranted: () =>
      this.call<RuntimeCapability[]>('permission', 'permission.getGranted', undefined, { grantRequired: false }),
    request: (capabilities: RuntimeCapability[]) =>
      this.call<RuntimeCapability[]>('permission', 'permission.request', { capabilities }, { grantRequired: false }),
    openSettings: () =>
      this.call<void>('permission', 'permission.openSettings', undefined, { grantRequired: false }),
  }

  readonly analytics = {
    track: (eventName: string, properties?: Record<string, unknown>) =>
      this.call<void>('analytics', 'analytics.track', { eventName, properties }, { grantRequired: false }),
  }
}
