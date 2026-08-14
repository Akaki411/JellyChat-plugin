import { postJson } from './api.js'

// WebRTC signaling against the plugin. The server resolves the caller's SyncPlay group
// itself, so the client only sends its offer. Non-trickle: the answer (with ICE candidates)
// comes back in one response; teardown is a single Leave call by peer id.

export const sendOffer = (senderSessionId, sdp) =>
    postJson('SyncPlayChat/Voice/Offer', {
        SenderSessionId: senderSessionId || '',
        Sdp: sdp
    }, true)

export const sendLeave = (peerId) =>
    postJson('SyncPlayChat/Voice/Leave', {
        PeerId: peerId
    }, false)
