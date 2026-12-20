import { describe, expect, it, vi } from 'vitest'
import {
  MiniAppRuntime,
  MiniAppRuntimeError,
  type RuntimeBridge,
  type RuntimeCapability,
  type RuntimeMethod,
} from './index'

function createBridge(overrides: Partial<RuntimeBridge> = {}) {
  const invoke = vi.fn(async () => ({ ok: true }))
  const bridge: RuntimeBridge = {
    supports: () => true,
    isGranted: () => true,
    invoke,
    ...overrides,
  }
  return { bridge, invoke }
}

describe('MiniAppRuntime', () => {
  it('fails closed when the host bridge is missing', async () => {
    const runtime = new MiniAppRuntime()
    await expect(runtime.app.getInfo()).rejects.toMatchObject({
      code: 'RUNTIME_UNAVAILABLE',
    } satisfies Partial<MiniAppRuntimeError>)
  })

  it('does not invoke unsupported capabilities', async () => {
    const { bridge, invoke } = createBridge({
      supports: (capability: RuntimeCapability) => capability !== 'network',
    })
    const runtime = new MiniAppRuntime(bridge)
    await expect(runtime.network.request({ url: 'https://example.test' })).rejects.toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE',
    })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('does not invoke a capability without a runtime grant', async () => {
    const { bridge, invoke } = createBridge({
      isGranted: (capability: RuntimeCapability) => capability !== 'storage',
    })
    const runtime = new MiniAppRuntime(bridge)
    await expect(runtime.storage.get('private-key')).rejects.toMatchObject({
      code: 'CAPABILITY_DENIED',
    })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('routes permitted calls through the host bridge only', async () => {
    const { bridge, invoke } = createBridge()
    const runtime = new MiniAppRuntime(bridge)
    await runtime.navigation.navigateTo('/pages/home', { source: 'share' })
    expect(invoke).toHaveBeenCalledWith('navigation.navigateTo', {
      route: '/pages/home',
      params: { source: 'share' },
    })
  })

  it('allows default-granted app, navigation, and storage APIs without a per-user grant', async () => {
    const { bridge, invoke } = createBridge({ isGranted: () => false })
    const runtime = new MiniAppRuntime(bridge)
    await runtime.app.getInfo()
    await runtime.navigation.getCurrentRoute()
    await runtime.storage.get('theme')
    expect(invoke).toHaveBeenCalledTimes(3)
  })

  it('allows permission requests before a grant exists', async () => {
    const { bridge, invoke } = createBridge({
      isGranted: () => false,
    })
    const runtime = new MiniAppRuntime(bridge)
    await runtime.permission.request(['network', 'storage'])
    expect(invoke).toHaveBeenCalledWith('permission.request', {
      capabilities: ['network', 'storage'],
    })
  })

  it('allows platform-mediated share handoff without a standing grant', async () => {
    const { bridge, invoke } = createBridge({
      isGranted: () => false,
    })
    const runtime = new MiniAppRuntime(bridge)
    await runtime.share.share({ title: 'Demo', path: '/pages/index' })
    expect(invoke).toHaveBeenCalledWith('share.share', {
      options: { title: 'Demo', path: '/pages/index' },
    })
  })
})
