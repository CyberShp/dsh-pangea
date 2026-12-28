// Wait for the product policy and update guard before exposing the transport.
export const name = 'dsh-pangea-acp-product'
export const inject = ['pangeaAcpPolicy', 'pangeaUpdateAdmission']
export { applyProduct as apply } from './desktop.js'
