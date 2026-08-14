import { fetchJson, logDebug } from './api.js'

const DISABLED = { Enabled: false }

// Reads the client-relevant voice configuration exposed by the plugin. When voice is
// disabled (or the request fails) the chat stays exactly as the text-only chat.
export const fetchVoiceConfig = async () =>
{
    try
    {
        const config = await fetchJson('SyncPlayChat/Voice/Config')
        return config && typeof config === 'object' ? config : DISABLED
    }
    catch (err)
    {
        logDebug('Failed to fetch voice config', err)
        return DISABLED
    }
}
