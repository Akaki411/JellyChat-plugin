import { logDebug } from './api.js'
import { onWebSocketMessage, onWebSocketReconnect } from './socket.js'

const IN_TYPES = new Set(['groupjoined', 'userjoined', 'userleft', 'stateupdate', 'playqueue'])
const OUT_TYPES = new Set(['groupleft', 'notingroup', 'groupdoesnotexist'])

const classify = (payload) =>
{
    if (!payload || typeof payload !== 'object') return null
    if (payload.MessageType === 'SyncPlayCommand') return 'in'
    if (payload.MessageType !== 'SyncPlayGroupUpdate') return null

    const data = payload.Data || {}
    const type = typeof data.Type === 'string' ? data.Type.toLowerCase() : ''
    if (!type) return null

    if (OUT_TYPES.has(type)) return 'out'
    if (IN_TYPES.has(type)) return 'in'

    return null
}

export const subscribeSyncPlayPresence = ({ onIn, onOut, onReconnect } = {}) =>
{
    const handleEvent = (event) =>
    {
        let payload
        try
        {
            payload = JSON.parse(event.data)
        }
        catch (err)
        {
            return
        }

        const verdict = classify(payload)
        if (verdict === 'in') { if (onIn) onIn() }
        else if (verdict === 'out') { if (onOut) onOut() }
    }

    const offMessage = onWebSocketMessage(handleEvent)
    const offReconnect = onReconnect ? onWebSocketReconnect(onReconnect) : () => {}

    logDebug('SyncPlay presence listener attached')

    return () =>
    {
        offMessage()
        offReconnect()
    }
}
