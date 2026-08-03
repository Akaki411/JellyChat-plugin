import { logDebug } from './api.js'

const WATCH_INTERVAL_MS = 2000

const findWebSocket = () =>
{
    const client = window.ApiClient
    if (!client) return null

    return client._webSocket || client.webSocket || (client._serverInfo && client._serverInfo.webSocket) || null
}

const messageHandlers = new Set()
const reconnectHandlers = new Set()

let currentSocket = null
let watchId = 0

const handleMessage = (event) =>
{
    for (const handler of messageHandlers)
    {
        try
        {
            handler(event)
        }
        catch (err)
        {
            logDebug('WebSocket message handler failed', err)
        }
    }
}

const attach = () =>
{
    const candidate = findWebSocket()
    if (!candidate || candidate === currentSocket) return

    const isReconnect = currentSocket !== null

    if (currentSocket)
    {
        try { currentSocket.removeEventListener('message', handleMessage) }
        catch (err) { logDebug('Failed to detach stale web socket', err) }
    }

    currentSocket = candidate
    currentSocket.addEventListener('message', handleMessage)
    logDebug('JellyChat web socket attached', { reconnect: isReconnect })

    if (isReconnect)
    {
        for (const handler of reconnectHandlers)
        {
            try { handler() }
            catch (err) { logDebug('WebSocket reconnect handler failed', err) }
        }
    }
}

const ensureWatching = () =>
{
    attach()
    if (!watchId) watchId = window.setInterval(attach, WATCH_INTERVAL_MS)
}

export const onWebSocketMessage = (handler) =>
{
    messageHandlers.add(handler)
    ensureWatching()
    return () => { messageHandlers.delete(handler) }
}

export const onWebSocketReconnect = (handler) =>
{
    reconnectHandlers.add(handler)
    ensureWatching()
    return () => { reconnectHandlers.delete(handler) }
}
