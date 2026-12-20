import { describe, expect, it, vi } from 'vitest'
import { MiniAppRuntime, MiniAppRuntimeError, type RuntimeBridge, type RuntimeCapability } from './index'

function createBridge(overrides: Partial<RuntimeBridge> = {}) {
  const invoke = vi.fn(async () => ({ ok: true }))
  const bridge: RuntimeBridge = { supports: () => true, isGranted: () => true, invoke, ...overrides }
  return { bridge, invoke }
}

describe('MiniAppRuntime', () => {
  it('fails closed when the host bridge is missing', async () => {
    await expect(new MiniAppRuntime().app.getInfo()).rejects.toMatchObject({ code: 'RUNTIME_UNAVAILABLE' } satisfies Partial<MiniAppRuntimeError>)
  })
  it('does not invoke unsupported capabilities', async () => {
    const { bridge, invoke } = createBridge({ supports: (capability: RuntimeCapability) => capability !== 'network' })
    await expect(new MiniAppRuntime(bridge).network.request({ url: 'https://example.test' })).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it('does not invoke a capability without a runtime grant', async () => {
    const { bridge, invoke } = createBridge({ isGranted: (capability: RuntimeCapability) => capability !== 'filesystem' })
    await expect(new MiniAppRuntime(bridge).filesystem.chooseFile({ multiple: true })).rejects.toMatchObject({ code: 'CAPABILITY_DENIED' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it('routes navigation through the host bridge only', async () => {
    const { bridge, invoke } = createBridge()
    await new MiniAppRuntime(bridge).navigation.navigateTo('/pages/home', { source: 'share' })
    expect(invoke).toHaveBeenCalledWith('navigation.navigateTo', { route: '/pages/home', params: { source: 'share' } })
  })
  it('keeps app/navigation/storage APIs available without per-user grants', async () => {
    const { bridge, invoke } = createBridge({ isGranted: () => false })
    const runtime = new MiniAppRuntime(bridge)
    await runtime.app.getInfo(); await runtime.navigation.getCurrentRoute(); await runtime.storage.get('theme')
    expect(invoke).toHaveBeenCalledTimes(3)
  })
  it('allows permission requests and platform-mediated sharing before a standing grant', async () => {
    const { bridge, invoke } = createBridge({ isGranted: () => false })
    const runtime = new MiniAppRuntime(bridge)
    await runtime.permission.request(['network', 'storage'])
    await runtime.share.share({ title: 'Demo', path: '/pages/index' })
    expect(invoke).toHaveBeenNthCalledWith(1, 'permission.request', { capabilities: ['network', 'storage'] })
    expect(invoke).toHaveBeenNthCalledWith(2, 'share.share', { options: { title: 'Demo', path: '/pages/index' } })
  })
  it('exposes lifecycle subscription methods through the bridge', async () => {
    const { bridge, invoke } = createBridge()
    const listener = vi.fn()
    const runtime = new MiniAppRuntime(bridge)
    await runtime.lifecycle.onShow(listener)
    expect(invoke).toHaveBeenCalledWith('lifecycle.onShow', { listener })
  })
  it('keeps user-consent login handoff host-mediated', async () => {
    const { bridge, invoke } = createBridge({ isGranted: () => false })
    await new MiniAppRuntime(bridge).auth.login({ scopes: ['profile.basic'] })
    expect(invoke).toHaveBeenCalledWith('auth.login', { options: { scopes: ['profile.basic'] } })
  })
  it('requires grants for file and network access', async () => {
    const { bridge, invoke } = createBridge({ isGranted: (capability: RuntimeCapability) => capability !== 'filesystem' })
    await expect(new MiniAppRuntime(bridge).filesystem.chooseFile({ multiple: true })).rejects.toMatchObject({ code: 'CAPABILITY_DENIED' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it('exposes upload, download and socket operations through the grant-checked network bridge', async () => {
    const { bridge, invoke } = createBridge()
    const runtime = new MiniAppRuntime(bridge)
    const file = { id: 'opaque-file-ref' }
    await runtime.network.uploadFile({ url: 'https://uploads.example.test', file })
    await runtime.network.downloadFile({ url: 'https://downloads.example.test' })
    await runtime.network.connectSocket({ url: 'wss://socket.example.test', protocols: ['v1'] })
    expect(invoke).toHaveBeenNthCalledWith(1, 'network.uploadFile', { options: { url: 'https://uploads.example.test', file } })
    expect(invoke).toHaveBeenNthCalledWith(2, 'network.downloadFile', { options: { url: 'https://downloads.example.test' } })
    expect(invoke).toHaveBeenNthCalledWith(3, 'network.connectSocket', { options: { url: 'wss://socket.example.test', protocols: ['v1'] } })
  })
  it('exposes app-scoped storage quota information without a separate grant', async () => {
    const { bridge, invoke } = createBridge({ isGranted: () => false })
    await new MiniAppRuntime(bridge).storage.getInfo()
    expect(invoke).toHaveBeenCalledWith('storage.getInfo', undefined)
  })
  it('accepts bounded developer analytics events and sends only normalized properties to the host', async () => {
    const { bridge, invoke } = createBridge()
    await new MiniAppRuntime(bridge).analytics.track('checkout_started', {
      product_type: 'ebook',
      item_count: 2,
      has_discount: false,
    })
    expect(invoke).toHaveBeenCalledWith('analytics.track', {
      eventName: 'checkout_started',
      properties: { product_type: 'ebook', item_count: 2, has_discount: false },
    })
  })
  it('rejects malformed analytics event names before invoking the host', async () => {
    const { bridge, invoke } = createBridge()
    await expect(new MiniAppRuntime(bridge).analytics.track('Checkout Started')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it('rejects personal-data property keys and nested analytics payloads', async () => {
    const { bridge, invoke } = createBridge()
    const runtime = new MiniAppRuntime(bridge)
    await expect(runtime.analytics.track('signup_completed', { email: 'private@example.test' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    await expect(runtime.analytics.track('signup_completed', { user_id: 'user-1' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    await expect(runtime.analytics.track('signup_completed', { session_id: 'session-1' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    await expect(runtime.analytics.track('signup_completed', { profile: { plan: 'free' } as never })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it('bounds analytics property count, string size and serialized bytes', async () => {
    const { bridge, invoke } = createBridge()
    const runtime = new MiniAppRuntime(bridge)
    await expect(runtime.analytics.track('event_one', Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`field_${i}`, true])))).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    await expect(runtime.analytics.track('event_two', { label: 'x'.repeat(257) })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    await expect(runtime.analytics.track('event_three', { label: 'x'.repeat(4090) })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it('measures the analytics payload limit in UTF-8 bytes and rejects non-finite numbers', async () => {
    const { bridge, invoke } = createBridge()
    const runtime = new MiniAppRuntime(bridge)
    await expect(runtime.analytics.track('unicode_payload', { label: '界'.repeat(1400) })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    await expect(runtime.analytics.track('invalid_number', { ratio: Number.NaN })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    await expect(runtime.analytics.track('infinite_number', { ratio: Number.POSITIVE_INFINITY })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it('routes commerce calls through the existing commerce authority bridge', async () => {
    const { bridge, invoke } = createBridge()
    await new MiniAppRuntime(bridge).commerce.createOrder({ productId: 'opaque-product-id', quantity: 1 })
    expect(invoke).toHaveBeenCalledWith('commerce.createOrder', { options: { productId: 'opaque-product-id', quantity: 1 } })
  })
})
