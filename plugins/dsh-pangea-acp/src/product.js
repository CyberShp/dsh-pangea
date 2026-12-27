import { apply as install } from './index.js'

// Wait for the product policy and update guard before exposing the transport.
export const name = 'dsh-pangea-acp-product'
export const inject = ['pangeaAcpPolicy', 'pangeaUpdateAdmission']
export const apply = ctx => install(ctx, { requireProductHost: true })
