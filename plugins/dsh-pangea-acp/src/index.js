import { createAcpService } from './service.js'
export { createAcpService }
export { configuredProviders } from './config.js'

export const name = 'dsh-pangea-acp'
export const inject = []

export function apply(ctx, config = {}) {
  const policy = ctx.get('pangeaAcpPolicy')
  const admission = ctx.get('pangeaUpdateAdmission')
  if (config.requireProductHost && (!policy || !admission)) {
    throw Error('ACP requires the product policy and update admission services')
  }
  const service = createAcpService({
    admission,
    desktop: config.requireProductHost ? config.desktop : undefined,
    analysisMcpServers: policy && ((handle, caps) => policy.analysisMcpServers(handle, caps)),
    warn: text => ctx.logger?.warn(text)
  })
  ctx.provide('pangeaAcp', service)
  ctx.effect(() => () => service.dispose())
}
