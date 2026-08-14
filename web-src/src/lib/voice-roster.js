import { onWebSocketMessage } from './socket.js'
import { suppressChatToast } from './incoming.js'
import { logDebug } from './api.js'

const VOICE_HEADER = 'JellyChatVoice'

// The server pushes voice control messages (currently the room roster) over the same
// session web-socket used for chat, as a DisplayMessage with a dedicated header. We route
// those to the voice engine and suppress the built-in toast they would otherwise raise.
export const subscribeVoiceControl = (onRoster) =>
    onWebSocketMessage((event) =>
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

        if (!payload || payload.MessageType !== 'GeneralCommand') return

        const data = payload.Data || {}
        if (data.Name !== 'DisplayMessage') return

        const args = data.Arguments || data
        if (args.Header !== VOICE_HEADER) return

        const raw = typeof args.Text === 'string' ? args.Text.trim() : ''
        suppressChatToast(raw)

        try
        {
            const message = JSON.parse(raw)
            if (message && message.Type === 'roster' && Array.isArray(message.Peers))
            {
                onRoster(message)
            }
        }
        catch (err)
        {
            logDebug('Failed to parse voice control message', err)
        }
    })
