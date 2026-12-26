import {
  decodeAndTrim,
  parseBoolOrPresence,
  parseInsecure,
  parsePortOrDefault,
  parseQueryStringNormalized,
  parseUrlLike,
  safeDecodeURIComponent,
  stripUriScheme,
} from './helpers'

// Port hopping puts a list or range where the port goes, e.g. `host:443,20000-30000`.
const PORT_LIST_RE = /^([^?#]*@[^?#/]*?):(\d+)([,-][\d,-]+)(?=[/?#]|$)/

export function URI_Hysteria2(line: string): IProxyHysteria2Config {
  const afterScheme = stripUriScheme(
    line,
    ['hysteria2', 'hy2'],
    'Invalid hysteria2 uri',
  )
  if (!afterScheme) {
    throw new Error('Invalid hysteria2 uri')
  }
  const portList = PORT_LIST_RE.exec(afterScheme)
  const {
    auth: passwordRaw,
    host: server,
    port,
    query: addons,
    fragment: nameRaw,
  } = parseUrlLike(afterScheme.replace(PORT_LIST_RE, '$1:$2'), {
    requireAuth: true,
    errorMessage: 'Invalid hysteria2 uri',
  })
  const portNum = parsePortOrDefault(port, 443)
  const password = safeDecodeURIComponent(passwordRaw) ?? passwordRaw

  const decodedName = decodeAndTrim(nameRaw)

  const name = decodedName ?? `Hysteria2 ${server}:${portNum}`

  const proxy: IProxyHysteria2Config = {
    type: 'hysteria2',
    name,
    server,
    port: portNum,
    password,
  }

  const params = parseQueryStringNormalized(addons)

  proxy.sni = params.sni
  if (!proxy.sni && params.peer) {
    proxy.sni = params.peer
  }
  if (params.obfs && params.obfs !== 'none') {
    proxy.obfs = params.obfs
  }

  proxy.ports =
    params.mport ?? (portList ? portList[2] + portList[3] : undefined)
  proxy['obfs-password'] = params['obfs-password']
  const insecure = parseInsecure(params)
  if (insecure !== undefined) proxy['skip-cert-verify'] = insecure
  if (Object.prototype.hasOwnProperty.call(params, 'fastopen')) {
    proxy.tfo = parseBoolOrPresence(params.fastopen)
  }
  proxy.fingerprint = params.pinSHA256

  return proxy
}
