import type { Request } from '@adonisjs/core/http'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP, SocketAddress } from 'node:net'
import env from '#start/env'

// Cloudflare origin IP ranges, https://www.cloudflare.com/ips/ (2026-12-21).
const cloudflare = new BlockList()
for (const range of [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
]) {
  const [network, bits] = range.split('/')
  cloudflare.addSubnet(network, Number(bits), isIP(network) === 6 ? 'ipv6' : 'ipv4')
}

function address(value?: string) {
  if (!value || value.includes('%') || !isIP(value)) return
  if (isIP(value) === 4) return value
  const ip = new SocketAddress({ address: value, family: 'ipv6' }).address
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip
}

export async function waitlistIp(request: Request) {
  const peer = address(request.request.socket.remoteAddress)
  if (!peer) return 'unknown'
  const proxy = env.get('WAITLIST_TRUSTED_PROXY_HOST')
  if (!proxy) return peer

  // Resolve the configured Docker service, never a request-supplied hostname.
  // Container addresses can change or be reassigned on a proxy restart.
  const trusted = await lookup(proxy, { all: true }).catch(() => [])
  if (!trusted.some((entry) => address(entry.address) === peer)) return peer

  // Traefik overwrites X-Forwarded-For with its direct peer. Reject chains.
  const upstream = address(request.header('x-forwarded-for'))
  if (!upstream) return peer
  if (!cloudflare.check(upstream, isIP(upstream) === 6 ? 'ipv6' : 'ipv4')) return upstream
  return address(request.header('cf-connecting-ip')) ?? upstream
}
